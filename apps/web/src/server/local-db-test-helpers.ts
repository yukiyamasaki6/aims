// ローカルのDBに直接つなぐ接続で、複数の接続の競合(ロックの待ち)を作るDB検査(`*.db.test.ts`)の補助。
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect } from "vitest";

// ローカルのテスト用DBだけに接続する。ホストが手元でなければ、本番へ向けた書き換えを避けるため実行しない。
const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
// 競合の検査で、ロックの待ちが解けないときに接続を残さないための上限。
const SESSION_TIMEOUT = "15s";
const TARGET_FACE_ID = "a1000000-0000-0000-0000-000000000001";

async function connectLocalDb(): Promise<Client> {
  const connectionString =
    process.env.DB_TEST_DATABASE_URL ?? LOCAL_DATABASE_URL;
  const url = new URL(connectionString);
  // `?host=`などのクエリは、検査したホストと別の接続先へ向けられるため認めない。
  if (!LOCAL_HOSTS.has(url.hostname) || url.search !== "")
    throw new Error(
      "DB検査のDBは、クエリを含まないローカルのホストの接続文字列だけを使える。",
    );
  const client = new Client({ connectionString });
  await client.connect();
  return client;
}

export async function withLocalDb<T>(
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = await connectLocalDb();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export type DbSession = { client: Client; pid: number };

async function openSession(): Promise<DbSession> {
  const client = await connectLocalDb();
  await client.query(`set lock_timeout = '${SESSION_TIMEOUT}'`);
  await client.query(`set statement_timeout = '${SESSION_TIMEOUT}'`);
  const { rows } = await client.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  return { client, pid: rows[0].pid };
}

// 指定した本数の接続を開き、終わりに、開いた順に取り消して閉じる。先の接続のロックを解くと、待っていた後の接続が進む。
export async function withDbSessions<T>(
  count: number,
  run: (sessions: DbSession[]) => Promise<T>,
): Promise<T> {
  const sessions: DbSession[] = [];
  try {
    while (sessions.length < count) sessions.push(await openSession());
    return await run(sessions);
  } finally {
    for (const { client } of sessions) {
      await client.query("rollback").catch(() => undefined);
      await client.end();
    }
  }
}

// 接続のトランザクションを開き、認証済みの利用者としてRPCを呼べる状態にする。
export async function beginAs(session: DbSession, userId: string) {
  await session.client.query("begin");
  await session.client.query("set local role authenticated");
  await session.client.query(
    "select set_config('request.jwt.claims', $1, true)",
    [JSON.stringify({ sub: userId, role: "authenticated" })],
  );
}

// 接続の実行中の文が、何かのロックを待つ状態になるまで待つ。待ち先は特定しないため、待ち先が意図と違っても通る。待ち先が分かるときは`expectBlockedBy`を使う。
export async function expectWaitingForLock(session: DbSession) {
  await withLocalDb((observer) =>
    expect
      .poll(
        async () => {
          const { rows } = await observer.query<{ type: string | null }>(
            "select wait_event_type as type from pg_stat_activity where pid = $1",
            [session.pid],
          );
          return rows[0]?.type;
        },
        { timeout: 10_000 },
      )
      .toBe("Lock"),
  );
}

// 接続が、操作を待たせるために、履歴の表を共有ロックで保持する(挿入・削除を待たせる)。接続のトランザクションの確定で解く。
export async function lockHistoryTable(
  session: DbSession,
  table:
    | "shot_events"
    | "distance_events"
    | "round_events"
    | "round_owner_events",
) {
  await session.client.query("begin");
  await session.client.query(`lock table public.${table} in share mode`);
}

// waiterの実行中の文が、blockerのトランザクションに待たされる状態になるまで待つ。
export async function expectBlockedBy(waiter: DbSession, blocker: DbSession) {
  await withLocalDb((observer) =>
    expect
      .poll(
        async () => {
          const { rows } = await observer.query<{ blocked: boolean }>(
            "select $2 = any(pg_blocking_pids($1)) as blocked",
            [waiter.pid, blocker.pid],
          );
          return rows[0].blocked;
        },
        { timeout: 10_000 },
      )
      .toBe(true),
  );
}

// 確認済みの利用者を、認証サービスの表へ直接入れる(公開側の利用者の行は、挿入の契機で作られる)。メールを経ず、管理の鍵を使わない。
export async function createLocalUsers(count: number): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  await withLocalDb((client) =>
    client.query(
      "insert into auth.users (id, email) select id, id || '@aims.test' from unnest($1::uuid[]) as id",
      [ids],
    ),
  );
  return ids;
}

// 検査が作った利用者と、その利用者のラウンド・チームの記録を、アカウント削除と同じ処理で消す。既に削除された利用者を含めてよい。
// 管理者が1人のチームはアカウント削除が拒否するため、先にチームを消す。
export async function purgeLocalUsers(userIds: string[]) {
  await withLocalDb(async (client) => {
    await client.query(
      "delete from public.teams where id in (select team_id from public.team_members where user_id = any($1::uuid[]))",
      [userIds],
    );
    for (const userId of userIds)
      await client.query("select public.purge_account($1)", [userId]);
  });
}

export type SharedRound = { roundId: string; distanceId: string };

// 指定した接続から、射手の番号を指定して、エンド1のマス(既定は射手の番号と同じ番号)へ記録する。
export function recordOn(
  session: DbSession,
  round: SharedRound,
  shooterNumber: number,
  shotNumber = shooterNumber,
) {
  return session.client.query<{ result: { reason: string | null }[] }>(
    "select public.record_shots($1::jsonb) as result",
    [
      JSON.stringify([
        {
          shot_event_id: randomUUID(),
          distance_id: round.distanceId,
          end_number: 1,
          shot_number: shotNumber,
          score_str: "9",
          score_int: 9,
          shooter_number: shooterNumber,
        },
      ]),
    ],
  );
}

// 所有者を、DBへ直接加える。番号を指定すると、その番号を持つ所有者にする。
function addOwner(roundId: string, userId: string, shooterNumber?: number) {
  return withLocalDb((client) =>
    client.query(
      "insert into public.round_owners (round_id, user_id, shooter_number) values ($1, $2, $3)",
      [roundId, userId, shooterNumber ?? null],
    ),
  );
}

// 1人目が作ったラウンドに、残りの所有者(番号2から)と番号を持たない所有者を加え、番号を持つ所有者が自分の番号の矢を記録する。
export async function createSharedRound(
  numbered: string[],
  numberless?: string,
): Promise<SharedRound> {
  const round = { roundId: randomUUID(), distanceId: randomUUID() };
  await withDbSessions(1, async ([session]) => {
    await beginAs(session, numbered[0]);
    await session.client.query(
      `select public.create_round($1, $2, '競合', '2026-08-24', 'outdoor', 'recurve', $3::jsonb)`,
      [
        randomUUID(),
        round.roundId,
        JSON.stringify([
          {
            distance_event_id: randomUUID(),
            id: round.distanceId,
            position_key: "a",
            distance: 18,
            is_marked: true,
            total_ends: 12,
            arrows_per_end: 3,
            target_face_id: TARGET_FACE_ID,
          },
        ]),
      ],
    );
    await session.client.query("commit");
  });
  for (const [index, userId] of numbered.entries()) {
    if (index > 0) await addOwner(round.roundId, userId, index + 1);
  }
  if (numberless) await addOwner(round.roundId, numberless);
  for (const [index, userId] of numbered.entries()) {
    await withDbSessions(1, async ([session]) => {
      await beginAs(session, userId);
      await recordOn(session, round, index + 1);
      await session.client.query("commit");
    });
  }
  return round;
}

export async function beginPurge(session: DbSession, userId: string) {
  await session.client.query("begin");
  await session.client.query("select public.purge_account($1)", [userId]);
}

// 先の接続のトランザクションを開いたまま後の操作を呼び、ロックの待ちを確かめてから先を確定して、後の操作の結果を返して確定する。
export async function commitAfterWaiting<T>(
  first: DbSession,
  second: DbSession,
  run: () => Promise<T>,
): Promise<T> {
  const waiting = run();
  // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
  waiting.catch(() => undefined);
  await expectBlockedBy(second, first);
  await first.client.query("commit");
  const result = await waiting;
  await second.client.query("commit");
  return result;
}
