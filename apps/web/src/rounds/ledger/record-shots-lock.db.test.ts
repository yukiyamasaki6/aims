// DBに当てる検査(書き込みとラウンドを排他ロックする操作の競合)。記録・距離の変更・矢の取消は、権限と無効化の確認から最初の挿入までの間も、他の操作にラウンドを変えさせないことを確かめる。`pnpm --filter web test:db`で走らせる。
// 別の接続が履歴の表を共有ロックして、ラウンドを共有ロックする書き込み(記録、距離の変更、矢の取消)を、確認の後の最初の挿入の位置で止める。
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAs,
  createLocalUsers,
  createSharedRound,
  type DbSession,
  expectBlockedBy,
  lockHistoryTable,
  purgeLocalUsers,
  recordOn,
  type SharedRound,
  withDbSessions,
  withLocalDb,
} from "@/server/local-db-test-helpers";

// 記録するマス。ラウンドの作成時に記録済みのマスと重ならない。
const NEW_SHOT_NUMBER = 3;
const TARGET_FACE_ID = "a1000000-0000-0000-0000-000000000001";

type Stall<R> = {
  // 止める履歴の表(書き込みが最初に挿入する表)。
  table: "shot_events" | "distance_events";
  start: (session: DbSession) => Promise<R>;
};

// 書き込みを、最初の挿入で止めた状態にし、続けて操作を呼んで、書き込みに待たされることを確かめ、書き込みの確定の後に両方の結果を返す。
async function runWhileStalled<R, T>(
  stall: Stall<R>,
  writer: string,
  operator: string,
  operate: (session: DbSession) => Promise<T>,
) {
  return withDbSessions(3, async ([holder, write, operation]) => {
    await lockHistoryTable(holder, stall.table);
    await beginAs(write, writer);
    const writing = stall.start(write);
    // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
    writing.catch(() => undefined);
    await expectBlockedBy(write, holder);
    await beginAs(operation, operator);
    const operating = operate(operation);
    operating.catch(() => undefined);
    await expectBlockedBy(operation, write);
    await holder.client.query("commit");
    const written = await writing;
    await write.client.query("commit");
    const operated = await operating;
    await operation.client.query("commit");
    return { written, operated };
  });
}

// 指定した書き込みの呼び出しを、指定した表への最初の挿入で止める。結果は、全ての要素が適用されたかを返す。
function stallOn(
  table: Stall<boolean>["table"],
  sql: string,
  params: () => unknown[],
): Stall<boolean> {
  return {
    table,
    start: async (session) => {
      const { rows } = await session.client.query<{
        result: { applied: boolean } | { applied: boolean }[];
      }>(sql, params());
      return [rows[0].result].flat().every((r) => r.applied);
    },
  };
}

// 記録を、最初の挿入で止める。
function recording(round: SharedRound): Stall<string[]> {
  return {
    table: "shot_events",
    start: async (session) => {
      const done = await recordOn(session, round, 1, NEW_SHOT_NUMBER);
      return done.rows[0].result.map((r) => r.reason ?? "applied");
    },
  };
}

// 距離の入力方式と入力した小計。
function distanceMode(distanceId: string) {
  return withLocalDb(async (client) => {
    const { rows } = await client.query<{ mode: string; total: number | null }>(
      "select mode, total::int from public.distances where id = $1",
      [distanceId],
    );
    return rows[0];
  });
}

function shotNumbers(roundId: string) {
  return withLocalDb(async (client) => {
    const { rows } = await client.query<{ shot_number: number }>(
      "select shot_number::int from public.shots where round_id = $1 order by shot_number",
      [roundId],
    );
    return rows.map((row) => row.shot_number);
  });
}

describe("記録とラウンドを排他ロックする操作の競合を、今のDBに当てる", () => {
  const createdUsers: string[] = [];

  async function newUsers(count: number) {
    const ids = await createLocalUsers(count);
    createdUsers.push(...ids);
    return ids;
  }

  afterEach(async () => {
    await purgeLocalUsers(createdUsers.splice(0));
  });

  it("記録が最初の挿入で止まっている間のラウンドの分割は、記録の確定を待ち、新しいラウンドに記録した矢まで写す", async () => {
    // Given
    const [u1, u2] = await newUsers(2);
    const round = await createSharedRound([u1, u2]);

    // When
    const { written, operated } = await runWhileStalled(
      recording(round),
      u1,
      u1,
      (session) =>
        session.client.query<{ id: string }>(
          "select public.split_round($1) as id",
          [round.roundId],
        ),
    );

    // Then
    expect(written).toEqual(["applied"]);
    const newRoundId = operated.rows[0].id;
    expect(await shotNumbers(newRoundId)).toEqual(
      await shotNumbers(round.roundId),
    );
    expect(await shotNumbers(newRoundId)).toContain(NEW_SHOT_NUMBER);
  });

  it.each([
    [
      "退出",
      2,
      (session: DbSession, roundId: string) =>
        session.client.query<{ result: { applied: boolean } }>(
          "select public.leave_round($1) as result",
          [roundId],
        ),
    ],
    [
      "削除",
      1,
      (session: DbSession, roundId: string) =>
        session.client.query<{ result: { applied: boolean } }>(
          "select public.disable_round($1, $2) as result",
          [randomUUID(), roundId],
        ),
    ],
  ])(
    "記録が最初の挿入で止まっている間のラウンドの%sは、記録の確定を待ち、記録を適用した後に成功する",
    async (_operation, owners, operate) => {
      // Given
      const users = await newUsers(owners);
      const round = await createSharedRound(users);

      // When
      const { written, operated } = await runWhileStalled(
        recording(round),
        users[0],
        users[owners - 1],
        (session) => operate(session, round.roundId),
      );

      // Then
      expect(written).toEqual(["applied"]);
      expect(operated.rows[0].result.applied).toBe(true);
      expect(await shotNumbers(round.roundId)).toContain(NEW_SHOT_NUMBER);
    },
  );

  it.each<[string, (round: SharedRound) => Stall<unknown>]>([
    [
      "距離の追加",
      (round) =>
        stallOn(
          "distance_events",
          "select public.create_distance($1, $2, $3, 'b', 30, 12, 3, $4, true) as result",
          () => [randomUUID(), randomUUID(), round.roundId, TARGET_FACE_ID],
        ),
    ],
    [
      "距離の変更",
      (round) =>
        stallOn(
          "distance_events",
          "select public.update_distance($1, $2, $3::jsonb) as result",
          () => [
            randomUUID(),
            round.distanceId,
            JSON.stringify({ distance: 50 }),
          ],
        ),
    ],
    [
      "距離の削除",
      (round) =>
        stallOn(
          "distance_events",
          "select public.disable_distance($1, $2) as result",
          () => [randomUUID(), round.distanceId],
        ),
    ],
    [
      "矢の取消",
      (round) =>
        stallOn(
          "shot_events",
          "select public.clear_shots($1::jsonb) as result",
          () => [
            JSON.stringify([
              {
                shot_event_id: randomUUID(),
                distance_id: round.distanceId,
                end_number: 1,
                shot_number: 1,
              },
            ]),
          ],
        ),
    ],
  ])(
    "%sが最初の挿入で止まっている間のラウンドの退出は、その確定を待ち、両方が適用される",
    async (_operation, stallFor) => {
      // Given
      const [u1, u2] = await newUsers(2);
      const round = await createSharedRound([u1, u2]);

      // When
      const { written, operated } = await runWhileStalled(
        stallFor(round),
        u1,
        u2,
        (session) =>
          session.client.query<{ result: { applied: boolean } }>(
            "select public.leave_round($1) as result",
            [round.roundId],
          ),
      );

      // Then
      expect(written).toBe(true);
      expect(operated.rows[0].result.applied).toBe(true);
    },
  );
  it("小計入力への切り替えが最初の挿入で止まっている間の矢の記録は、距離の行のロックで切り替えの確定を待ち、確定の後に効かない", async () => {
    // Given
    const [u1, u2] = await newUsers(2);
    const round = await createSharedRound([u1, u2]);

    // When
    const { written, operated } = await runWhileStalled(
      stallOn(
        "shot_events",
        "select public.update_distance($1, $2, $3::jsonb) as result",
        () => [
          randomUUID(),
          round.distanceId,
          JSON.stringify({ mode: "total" }),
        ],
      ),
      u1,
      u2,
      (session) => recordOn(session, round, 2, NEW_SHOT_NUMBER),
    );

    // Then
    expect(written).toBe(true);
    expect(operated.rows[0].result.map((r) => r.reason)).toEqual(["UNFIT"]);
    expect(await shotNumbers(round.roundId)).toEqual([]);
    // 作成のときに2人が記録した矢(9と9)の和。
    expect(await distanceMode(round.distanceId)).toEqual({
      mode: "total",
      total: 18,
    });
  });
});
