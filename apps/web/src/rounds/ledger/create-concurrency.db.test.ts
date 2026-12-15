// DBに当てる検査(同じ作成の並行)。ラウンドと距離の作成を、同じ識別子で独立した接続から並行に呼び、先の確定を待って記録した結果を返すことを確かめる。`pnpm --filter web test:db`で走らせる。
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAs,
  createLocalUsers,
  type DbSession,
  expectBlockedBy,
  purgeLocalUsers,
  withDbSessions,
  withLocalDb,
} from "@/server/local-db-test-helpers";

const SEED_FACE_ID = "a1000000-0000-0000-0000-000000000001";

// 作成(ラウンド、距離)が効いたときの結果。
const created = { applied: true, reason: null };

type Result = { result: Record<string, unknown> };

// 同じ距離の作成を、指定した接続から呼ぶ。
function createDistanceOn(
  session: DbSession,
  roundId: string,
  ids: { eventId: string; distanceId: string },
) {
  const result = session.client.query<Result>(
    `select public.create_distance($1, $2, $3, 'b', 30, 12, 3, $4, true) as result`,
    [ids.eventId, ids.distanceId, roundId, SEED_FACE_ID],
  );
  // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
  result.catch(() => undefined);
  return result;
}

// 同じラウンドの作成を、指定した接続から呼ぶ。関数が的の表を読む位置で待たせられるよう、距離を1つ持たせる。
function createRoundOn(
  session: DbSession,
  ids: {
    eventId: string;
    roundId: string;
    distanceEventId: string;
    distanceId: string;
  },
) {
  const distances = [
    {
      distance_event_id: ids.distanceEventId,
      id: ids.distanceId,
      target_face_id: SEED_FACE_ID,
      position_key: "a",
      is_marked: true,
      distance: 70,
      total_ends: 6,
      arrows_per_end: 6,
    },
  ];
  const result = session.client.query<Result>(
    `select public.create_round($1, $2, '並行の作成', '2026-12-08', 'outdoor', 'recurve', $3::jsonb) as result`,
    [ids.eventId, ids.roundId, JSON.stringify(distances)],
  );
  result.catch(() => undefined);
  return result;
}

// 保存された距離と、その作成の履歴の件数。
function distanceCounts(distanceId: string) {
  return withLocalDb(async (client) => {
    const { rows } = await client.query(
      `select (select count(*)::int from public.distances where id = $1) as distances,
              (select count(*)::int from public.distance_events where distance_id = $1) as events`,
      [distanceId],
    );
    return rows[0];
  });
}

// 作成したラウンドと、その作成の履歴・距離の件数。
function roundCounts(roundId: string) {
  return withLocalDb(async (client) => {
    const { rows } = await client.query(
      `select (select count(*)::int from public.rounds where id = $1) as rounds,
              (select count(*)::int from public.round_events where round_id = $1) as events,
              (select count(*)::int from public.distances where round_id = $1) as distances`,
      [roundId],
    );
    return rows[0];
  });
}

// 先の接続の作成が未確定のまま、後の接続が同じ作成を呼ぶ。後の接続は、ロックの待ちを経て、先の確定の後に結果を返す。
// blockerを渡すと、後の要求を、操作の照合と履歴の追加の間(関数が的の表を読む位置)で待たせる。関数を変えずに、その間で先の作成を確定させる。
async function createTwice(
  userId: string,
  create: (session: DbSession) => Promise<{ rows: Result[] }>,
  options: { holdAfterCheck: boolean },
) {
  return withDbSessions(3, async ([first, second, blocker]) => {
    await beginAs(first, userId);
    await beginAs(second, userId);
    const firstResult = await create(first);
    let lock: Promise<unknown> | undefined;
    if (options.holdAfterCheck) {
      await blocker.client.query("begin");
      lock = blocker.client.query(
        "lock table public.target_faces in access exclusive mode",
      );
      lock.catch(() => undefined);
      await expectBlockedBy(blocker, first);
    }
    const waiting = create(second);
    // 照合の後で止めるときの後の接続の待ち先は、先の接続ではなく、的の表を止めているblockerである。
    await expectBlockedBy(second, options.holdAfterCheck ? blocker : first);
    await first.client.query("commit");
    await lock;
    if (options.holdAfterCheck) await blocker.client.query("commit");
    const secondResult = await waiting;
    await second.client.query("commit");
    return [firstResult, secondResult].map((r) => r.rows[0].result);
  });
}

describe("同じ作成の並行を、今のDBに当てる", () => {
  const users: string[] = [];

  async function newUser() {
    const [userId] = await createLocalUsers(1);
    users.push(userId);
    return userId;
  }

  afterEach(async () => {
    await purgeLocalUsers(users.splice(0));
  });

  // 距離を1つ持つ作成済みのラウンドを返す。
  async function startRound(userId: string) {
    const roundId = randomUUID();
    await withDbSessions(1, async ([session]) => {
      await beginAs(session, userId);
      await session.client.query(
        `select public.create_round($1, $2, '並行の距離', '2026-12-08', 'outdoor', 'recurve', $3::jsonb)`,
        [
          randomUUID(),
          roundId,
          JSON.stringify([
            {
              distance_event_id: randomUUID(),
              id: randomUUID(),
              target_face_id: SEED_FACE_ID,
              position_key: "a",
              is_marked: true,
              distance: 18,
              total_ends: 12,
              arrows_per_end: 3,
            },
          ]),
        ],
      );
      await session.client.query("commit");
    });
    return roundId;
  }

  describe("距離の作成", () => {
    it("未確定の同じ作成と並行する距離の作成は、先の確定を待って記録した結果を返し、距離は1つになる", async () => {
      // Given
      const userId = await newUser();
      const roundId = await startRound(userId);
      const ids = { eventId: randomUUID(), distanceId: randomUUID() };

      // When
      const results = await createTwice(
        userId,
        (session) => createDistanceOn(session, roundId, ids),
        { holdAfterCheck: false },
      );

      // Then
      expect(results).toEqual([created, created]);
      expect(await distanceCounts(ids.distanceId)).toEqual({
        distances: 1,
        events: 1,
      });
    });

    it("操作の照合の後に同じ作成が確定しても、距離の作成は拒否せず記録した結果を返し、距離は1つになる", async () => {
      // Given
      const userId = await newUser();
      const roundId = await startRound(userId);
      const ids = { eventId: randomUUID(), distanceId: randomUUID() };

      // When
      const results = await createTwice(
        userId,
        (session) => createDistanceOn(session, roundId, ids),
        { holdAfterCheck: true },
      );

      // Then
      expect(results).toEqual([created, created]);
      expect(await distanceCounts(ids.distanceId)).toEqual({
        distances: 1,
        events: 1,
      });
    });
  });

  describe("ラウンドの作成", () => {
    const newIds = () => ({
      eventId: randomUUID(),
      roundId: randomUUID(),
      distanceEventId: randomUUID(),
      distanceId: randomUUID(),
    });

    it("未確定の同じ作成と並行するラウンドの作成は、先の確定を待って記録した結果を返し、ラウンドと距離は1つになる", async () => {
      // Given
      const userId = await newUser();
      const ids = newIds();

      // When
      const results = await createTwice(
        userId,
        (session) => createRoundOn(session, ids),
        { holdAfterCheck: false },
      );

      // Then
      expect(results).toEqual([created, created]);
      expect(await roundCounts(ids.roundId)).toEqual({
        rounds: 1,
        events: 1,
        distances: 1,
      });
    });

    it("操作の照合の後に同じ作成が確定しても、ラウンドの作成は拒否せず記録した結果を返し、ラウンドと距離は1つになる", async () => {
      // Given
      const userId = await newUser();
      const ids = newIds();

      // When
      const results = await createTwice(
        userId,
        (session) => createRoundOn(session, ids),
        { holdAfterCheck: true },
      );

      // Then
      expect(results).toEqual([created, created]);
      expect(await roundCounts(ids.roundId)).toEqual({
        rounds: 1,
        events: 1,
        distances: 1,
      });
    });
  });
});
