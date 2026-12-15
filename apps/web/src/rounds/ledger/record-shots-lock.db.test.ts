// DBに当てる検査(記録とラウンドを排他ロックする操作の競合)。記録は、権限と無効化の確認から最初の挿入までの間も、他の操作にラウンドを変えさせないことを確かめる。`pnpm --filter web test:db`で走らせる。
// 別の接続が矢の履歴の表を共有ロックして、記録を、確認の後の最初の挿入の位置で止める。
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAs,
  createLocalUsers,
  createSharedRound,
  type DbSession,
  expectBlockedBy,
  expectWaitingForLock,
  lockShotEvents,
  purgeLocalUsers,
  recordOn,
  type SharedRound,
  withDbSessions,
  withLocalDb,
} from "@/server/local-db-test-helpers";

// 記録するマス。ラウンドの作成時に記録済みのマスと重ならない。
const NEW_SHOT_NUMBER = 3;

// 記録を、最初の挿入で止めた状態にし、続けて操作を呼んで、記録に待たされることを確かめ、記録の確定の後に操作の結果を返す。
async function runWhileRecordingStalls<T>(
  round: SharedRound,
  recorder: string,
  operator: string,
  operate: (session: DbSession) => Promise<T>,
) {
  return withDbSessions(3, async ([holder, record, operation]) => {
    await lockShotEvents(holder);
    await beginAs(record, recorder);
    const recording = recordOn(record, round, 1, NEW_SHOT_NUMBER);
    // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
    recording.catch(() => undefined);
    await expectWaitingForLock(record);
    await beginAs(operation, operator);
    const operating = operate(operation);
    operating.catch(() => undefined);
    await expectBlockedBy(operation, record);
    await holder.client.query("commit");
    const recorded = await recording;
    await record.client.query("commit");
    const operated = await operating;
    await operation.client.query("commit");
    return {
      recordedReasons: recorded.rows[0].result.map((r) => r.reason),
      operated,
    };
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
    const { recordedReasons, operated } = await runWhileRecordingStalls(
      round,
      u1,
      u1,
      (session) =>
        session.client.query<{ id: string }>(
          "select public.split_round($1) as id",
          [round.roundId],
        ),
    );

    // Then
    expect(recordedReasons).toEqual([null]);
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
      const { recordedReasons, operated } = await runWhileRecordingStalls(
        round,
        users[0],
        users[owners - 1],
        (session) => operate(session, round.roundId),
      );

      // Then
      expect(recordedReasons).toEqual([null]);
      expect(operated.rows[0].result.applied).toBe(true);
      expect(await shotNumbers(round.roundId)).toContain(NEW_SHOT_NUMBER);
    },
  );
});
