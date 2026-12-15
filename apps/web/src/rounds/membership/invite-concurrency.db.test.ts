// DBに当てる検査(ラウンドの招待コードの発行・参加の競合)。公開RPCを独立した接続から呼び、先の操作がロックを保持した状態で、後の操作の待ちを確かめる。`pnpm --filter web test:db`で走らせる。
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

type RaceRound = {
  roundId: string;
  owner: string;
  coOwner: string;
  joiner: string;
  code: string;
};

// 番号1の所有者と番号を持たない所有者を持つラウンドと、まだ所有者でない参加者を用意する。招待コードは、有効か、期限切れか、無しにする。
async function createRaceRound(
  invite: "valid" | "expired" | "none",
): Promise<RaceRound> {
  const [owner, coOwner, joiner] = await createLocalUsers(3);
  const round: RaceRound = {
    roundId: randomUUID(),
    owner,
    coOwner,
    joiner,
    code: randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
  };
  await withLocalDb(async (db) => {
    await db.query("begin");
    await db.query(
      "update public.users set name = '競合' where id = any($1::uuid[])",
      [[owner, coOwner, joiner]],
    );
    await db.query(
      "insert into public.rounds (id,name,date,format,bow_type) values ($1,'競合','2026-12-11','outdoor','recurve')",
      [round.roundId],
    );
    await db.query(
      "insert into public.round_owners (round_id,user_id,shooter_number) values ($1,$2,1)",
      [round.roundId, owner],
    );
    await db.query(
      "insert into public.round_owners (round_id,user_id) values ($1,$2)",
      [round.roundId, coOwner],
    );
    if (invite !== "none")
      await db.query(
        "insert into public.round_invites (round_id,code,expires_at) values ($1,$2,now() + $3::interval)",
        [round.roundId, round.code, invite === "valid" ? "1 day" : "-1 hour"],
      );
    await db.query("commit");
  });
  return round;
}

async function finalState(round: RaceRound) {
  return withLocalDb(async (db) => {
    const { rows } = await db.query<{
      codes: number;
      code: string | null;
      expiresInSeconds: number | null;
      owners: string[];
      joinedEvents: number;
    }>(
      `select
      (select count(*)::int from public.round_invites where round_id=$1) as codes,
      (select code from public.round_invites where round_id=$1) as code,
      (select extract(epoch from expires_at - now())::float8 from public.round_invites where round_id=$1) as "expiresInSeconds",
      array(select user_id::text from public.round_owners where round_id=$1 order by user_id) as owners,
      (select count(*)::int from public.round_owner_events where round_id=$1 and user_id=$2 and author_id=$2 and type='ADDED') as "joinedEvents"`,
      [round.roundId, round.joiner],
    );
    return rows[0];
  });
}

function joinOn(session: DbSession, round: RaceRound) {
  return session.client.query<{ result: string }>(
    "select public.join_round($1) as result",
    [round.code],
  );
}

// 失敗するRPCではトランザクションが中断するので、エラーを値にしてからROLLBACKする。
async function rejectionOf(run: Promise<unknown>) {
  try {
    await run;
    return null;
  } catch (error) {
    return error as { code: string; message: string };
  }
}

async function commitBeforeWaitingResult(first: DbSession, second: DbSession) {
  await expectWaitingForLock(second);
  await first.client.query("commit");
}

describe("ラウンドの招待コードの発行・参加の競合を、今のDBに当てる", () => {
  const rounds: RaceRound[] = [];

  async function newRaceRound(invite: "valid" | "expired" | "none") {
    const round = await createRaceRound(invite);
    rounds.push(round);
    return round;
  }

  afterEach(async () => {
    await purgeLocalUsers(
      rounds.splice(0).flatMap((r) => [r.owner, r.coOwner, r.joiner]),
    );
  });

  it("期限切れの行がある状態の別所有者の同時発行は、一方だけが成功してコードと期限を返し、他方は23505の失敗になり、期限は成功した側の値になる", async () => {
    // Given
    const round = await newRaceRound("expired");

    // When
    const { issued, rejection } = await withDbSessions(
      2,
      async ([first, second]) => {
        await beginAs(first, round.owner);
        await beginAs(second, round.coOwner);
        const issued = await first.client.query<{
          code: string;
          expires_at: Date;
        }>(
          "select code, expires_at from public.issue_round_invite_code($1, 3600)",
          [round.roundId],
        );
        const waiting = rejectionOf(
          second.client.query(
            "select code, expires_at from public.issue_round_invite_code($1, 2592000)",
            [round.roundId],
          ),
        );
        await commitBeforeWaitingResult(first, second);
        const rejection = await waiting;
        await second.client.query("rollback");
        return { issued, rejection };
      },
    );

    // Then
    expect(rejection).toMatchObject({ code: "23505" });
    expect(issued.rows[0].code).toMatch(
      /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$/,
    );
    const state = await finalState(round);
    expect(state.codes).toBe(1);
    expect(state.code).toBe(issued.rows[0].code);
    // 成功した側の3600秒で、他方の30日間ではない。
    expect(state.expiresInSeconds).toBeGreaterThan(3500);
    expect(state.expiresInSeconds).toBeLessThanOrEqual(3600);
  });

  it("同じ利用者の同時参加は両方成功し、所有者とADDEDが各1件になる", async () => {
    // Given
    const round = await newRaceRound("valid");

    // When
    const results = await withDbSessions(2, async ([first, second]) => {
      await beginAs(first, round.joiner);
      await beginAs(second, round.joiner);
      const firstResult = await joinOn(first, round);
      const waiting = joinOn(second, round);
      waiting.catch(() => undefined);
      await commitBeforeWaitingResult(first, second);
      const secondResult = await waiting;
      await second.client.query("commit");
      return [firstResult, secondResult].map((r) => r.rows[0].result);
    });

    // Then
    expect(results).toEqual([round.roundId, round.roundId]);
    const state = await finalState(round);
    expect(state.owners.filter((id) => id === round.joiner)).toHaveLength(1);
    expect(state.joinedEvents).toBe(1);
  });
});
