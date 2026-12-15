// DBに当てる検査(アカウント削除と他の操作の競合)。複数の接続から、削除と他の操作を同時に当て、ロックによる直列化を確かめる。`pnpm --filter web test:db`で走らせる。
// 削除は、認可と外部の記録を持たない内部関数purge_accountを直接呼ぶ。
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAs,
  createLocalUsers,
  type DbSession,
  expectWaitingForLock,
  purgeLocalUsers,
  withDbSessions,
  withLocalDb,
} from "@/server/local-db-test-helpers";

const DELETED_USER_ID = "00000000-0000-4000-8000-000000000001";
const TARGET_FACE_ID = "a1000000-0000-0000-0000-000000000001";

type SharedRound = { roundId: string; distanceId: string };

// 指定した接続から、射手の番号を指定して、エンド1のその番号のマスへ記録する。
function recordOn(
  session: DbSession,
  round: SharedRound,
  shooterNumber: number,
) {
  return session.client.query<{ result: { reason: string | null }[] }>(
    "select public.record_shots($1::jsonb) as result",
    [
      JSON.stringify([
        {
          shot_event_id: randomUUID(),
          distance_id: round.distanceId,
          end_number: 1,
          shot_number: shooterNumber,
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
async function createSharedRound(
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

async function beginPurge(session: DbSession, userId: string) {
  await session.client.query("begin");
  await session.client.query("select public.purge_account($1)", [userId]);
}

// 先の接続のトランザクションを開いたまま後の操作を呼び、ロックの待ちを確かめてから先を確定して、後の操作の結果を返して確定する。
async function commitAfterWaiting<T>(
  first: DbSession,
  second: DbSession,
  run: () => Promise<T>,
): Promise<T> {
  const waiting = run();
  // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
  waiting.catch(() => undefined);
  await expectWaitingForLock(second);
  await first.client.query("commit");
  const result = await waiting;
  await second.client.query("commit");
  return result;
}

// 2接続から2人を同時に削除する。後の削除は、先の削除の確定を待つ。
async function purgeConcurrently(firstUser: string, secondUser: string) {
  await withDbSessions(2, async ([first, second]) => {
    await beginPurge(first, firstUser);
    await second.client.query("begin");
    await commitAfterWaiting(first, second, () =>
      second.client.query("select public.purge_account($1)", [secondUser]),
    );
  });
}

// ラウンドに残る記録の件数。
async function remainingRecords(roundId: string): Promise<number> {
  const { rows } = await withLocalDb((client) =>
    client.query<{ count: number }>(
      `select ((select count(*) from public.rounds where id = $1)
        + (select count(*) from public.round_owners where round_id = $1)
        + (select count(*) from public.round_owner_events where round_id = $1)
        + (select count(*) from public.distances where round_id = $1)
        + (select count(*) from public.shots where round_id = $1)
        + (select count(*) from public.round_events where round_id = $1)
        + (select count(*) from public.distance_events where round_id = $1)
        + (select count(*) from public.shot_events where round_id = $1))::int as count`,
      [roundId],
    ),
  );
  return rows[0].count;
}

// 所有者の番号と、矢と矢の履歴の射手の番号。
function shooterRecords(roundId: string) {
  return withLocalDb(async (client) => {
    const select = async (sql: string) =>
      (await client.query(sql, [roundId])).rows;
    return {
      owners: await select(
        "select user_id, shooter_number::int as shooter_number from public.round_owners where round_id = $1 order by user_id",
      ),
      shots: await select(
        "select shot_number, shooter_number from public.shots where round_id = $1 order by shot_number",
      ),
      events: await select(
        "select shot_number, shooter_number, author_id from public.shot_events where round_id = $1 order by shot_number",
      ),
    };
  });
}

// 2人の利用者がどちらも管理者のチームを、DBへ直接用意する。
async function createTeamOfAdmins(userIds: string[]) {
  const teamId = randomUUID();
  await withLocalDb(async (client) => {
    await client.query(
      "insert into public.teams (id, name) values ($1, '競合')",
      [teamId],
    );
    await client.query(
      `insert into public.team_members (team_id, user_id, role)
       select $1, id, 'admin' from unnest($2::uuid[]) as id`,
      [teamId, userIds],
    );
  });
  return teamId;
}

describe("アカウント削除と他の操作の競合を、今のDBに当てる", () => {
  const createdUsers: string[] = [];

  async function newUsers(count: number) {
    const ids = await createLocalUsers(count);
    createdUsers.push(...ids);
    return ids;
  }

  afterEach(async () => {
    await purgeLocalUsers(createdUsers.splice(0));
  });

  it("番号を持つ所有者と持たない所有者が同時にアカウントを削除しても、所有者のいないラウンドは記録を残さず消える", async () => {
    // Given
    const [a, b] = await newUsers(2);
    const round = await createSharedRound([a], b);
    expect(await remainingRecords(round.roundId)).toBeGreaterThan(0);

    // When
    await purgeConcurrently(a, b);

    // Then
    expect(await remainingRecords(round.roundId)).toBe(0);
  });

  it("所有者3人のうち2人が同時にアカウントを削除しても、残る所有者の番号と全ての矢の番号は変わらない", async () => {
    // Given
    const [a, b, c] = await newUsers(3);
    const round = await createSharedRound([a, b, c]);
    const before = await shooterRecords(round.roundId);

    // When
    await purgeConcurrently(a, b);

    // Then
    const after = await shooterRecords(round.roundId);
    expect(after.owners).toEqual([{ user_id: c, shooter_number: 3 }]);
    expect(after.shots).toEqual(before.shots);
    expect(after.events).toEqual([
      { ...before.events[0], author_id: DELETED_USER_ID },
      { ...before.events[1], author_id: DELETED_USER_ID },
      before.events[2],
    ]);
  });

  it("他の所有者の削除と並行するラウンドの削除は、削除の確定を待ち、残った1人の所有者の削除として成功する", async () => {
    // Given
    const [a, b] = await newUsers(2);
    const round = await createSharedRound([a, b]);

    // When
    const result = await withDbSessions(2, async ([first, second]) => {
      await beginPurge(first, a);
      await beginAs(second, b);
      return commitAfterWaiting(first, second, () =>
        second.client.query<{ result: { applied: boolean } }>(
          "select public.disable_round($1, $2) as result",
          [randomUUID(), round.roundId],
        ),
      );
    });

    // Then
    expect(result.rows[0].result.applied).toBe(true);
    const { rows } = await withLocalDb((client) =>
      client.query(
        "select disabled_at is not null as disabled from public.rounds where id = $1",
        [round.roundId],
      ),
    );
    expect(rows).toEqual([{ disabled: true }]);
  });

  it("唯一の所有者の削除と並行する本人の記録は、デッドロックせず削除の確定を待ってMISSINGになる", async () => {
    // Given
    const [owner] = await newUsers(1);
    const round = await createSharedRound([owner]);

    // When
    const result = await withDbSessions(2, async ([first, second]) => {
      await beginPurge(first, owner);
      await beginAs(second, owner);
      return commitAfterWaiting(first, second, () =>
        recordOn(second, round, 1),
      );
    });

    // Then
    expect(result.rows[0].result.map((r) => r.reason)).toEqual(["MISSING"]);
    expect(await remainingRecords(round.roundId)).toBe(0);
  });

  it("記録の確定の前に唯一の所有者を削除すると、削除は記録の確定を待ち、記録を残さず消す", async () => {
    // Given
    const [owner] = await newUsers(1);
    const round = await createSharedRound([owner]);

    // When
    const recorded = await withDbSessions(2, async ([first, second]) => {
      await beginAs(first, owner);
      const record = await recordOn(first, round, 1);
      await second.client.query("begin");
      await commitAfterWaiting(first, second, () =>
        second.client.query("select public.purge_account($1)", [owner]),
      );
      return record.rows[0].result.map((r) => r.reason);
    });

    // Then
    expect(recorded).toEqual([null]);
    expect(await remainingRecords(round.roundId)).toBe(0);
  });

  it("チームの管理者の脱退ともう1人の管理者のアカウント削除が同時でも、削除は脱退の確定を待って拒否され、管理者が残る", async () => {
    // Given
    const [a, b] = await newUsers(2);
    const teamId = await createTeamOfAdmins([a, b]);

    // When
    const rejection = await withDbSessions(2, async ([first, second]) => {
      await beginAs(first, b);
      await first.client.query("select public.remove_team_member($1, $2)", [
        teamId,
        b,
      ]);
      await second.client.query("begin");
      const purged = second.client
        .query("select public.purge_account($1)", [a])
        .then(
          () => null,
          (error: { code: string; message: string }) =>
            `${error.code} ${error.message}`,
        );
      await expectWaitingForLock(second);
      await first.client.query("commit");
      return purged;
    });

    // Then
    expect(rejection).toBe("23514 team_admin_required");
    const { rows } = await withLocalDb((client) =>
      client.query(
        "select user_id, role from public.team_members where team_id = $1",
        [teamId],
      ),
    );
    expect(rows).toEqual([{ user_id: a, role: "admin" }]);
  });
});
