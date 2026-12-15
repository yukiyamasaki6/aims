// DBに当てる検査(アカウント削除と記録のロックの順序)。削除が利用者の行を先に排他ロックすることで、削除と記録が互いの待ちで循環(デッドロック)しないことを確かめる。`pnpm --filter web test:db`で走らせる。
// 別の接続が矢の履歴の表を共有ロックして、削除を、利用者・ラウンドのロックを取った後の削除の位置で止める。
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAs,
  createLocalUsers,
  createSharedRound,
  expectWaitingForLock,
  lockHistoryTable,
  purgeLocalUsers,
  recordOn,
  withDbSessions,
} from "@/server/local-db-test-helpers";

describe("アカウント削除と記録のロックの順序を、今のDBに当てる", () => {
  const createdUsers: string[] = [];

  afterEach(async () => {
    await purgeLocalUsers(createdUsers.splice(0));
  });

  it("唯一の所有者の削除がラウンドを排他ロックして止まっている間に、本人の記録が始まっても、デッドロックせず削除が成功し、記録はMISSINGになる", async () => {
    // Given
    const [owner] = await createLocalUsers(1);
    createdUsers.push(owner);
    const round = await createSharedRound([owner]);

    // When
    const outcome = await withDbSessions(3, async ([holder, purge, record]) => {
      await lockHistoryTable(holder, "shot_events");
      await purge.client.query("begin");
      const purging = purge.client.query("select public.purge_account($1)", [
        owner,
      ]);
      // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
      purging.catch(() => undefined);
      await expectWaitingForLock(purge);
      await beginAs(record, owner);
      const recording = recordOn(record, round, 1);
      recording.catch(() => undefined);
      await expectWaitingForLock(record);
      await holder.client.query("commit");
      await purging;
      await purge.client.query("commit");
      const result = await recording.then(
        (done) => done.rows[0].result.map((r) => r.reason),
        (error: { code: string }) => error.code,
      );
      return result;
    });

    // Then
    expect(outcome).toEqual(["MISSING"]);
  });
});
