// DBに当てる検査(アカウント削除と記録のロックの順序)。削除が利用者の行を先に排他ロックすることで、削除と記録が互いの待ちで循環(デッドロック)しないことを確かめる。`pnpm --filter web test:db`で走らせる。
// 別の接続が矢の履歴の表を共有ロックして、削除を、利用者・ラウンドのロックを取った後の削除の位置で止める。
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAs,
  createLocalUsers,
  createSharedRound,
  expectBlockedBy,
  expectWaitingForLock,
  lockHistoryTable,
  purgeLocalUsers,
  recordOn,
  type SharedRound,
  withDbSessions,
} from "@/server/local-db-test-helpers";

const TARGET_FACE_ID = "a1000000-0000-0000-0000-000000000001";

type Write = {
  // 書き込みが最初に挿入する履歴の表。
  table:
    | "shot_events"
    | "distance_events"
    | "round_events"
    | "round_owner_events";
  // 所有者の数(書き込みの利用者は先頭の所有者)。
  owners: number;
  // 書き込みのSQLと引数。
  call: (round: SharedRound, users: string[]) => [string, unknown[]];
};

// 利用者の行のkey shareで削除と順序をそろえる書き込み。ラウンドを排他・共有ロックして、履歴へ挿入する。
const WRITES: [string, Write][] = [
  [
    "退出",
    {
      table: "round_owner_events",
      owners: 2,
      call: (round) => ["select public.leave_round($1)", [round.roundId]],
    },
  ],
  [
    "ラウンドの削除",
    {
      table: "round_events",
      owners: 1,
      call: (round) => [
        "select public.disable_round($1, $2)",
        [randomUUID(), round.roundId],
      ],
    },
  ],
  [
    "ラウンドの変更",
    {
      table: "round_events",
      owners: 2,
      call: (round) => [
        "select public.update_round($1, $2, $3::jsonb)",
        [randomUUID(), round.roundId, JSON.stringify({ name: "変更" })],
      ],
    },
  ],
  [
    "射手の番号の変更",
    {
      table: "round_owner_events",
      owners: 2,
      call: (round, users) => [
        "select public.set_round_owner_number($1, $2, 3)",
        [round.roundId, users[1]],
      ],
    },
  ],
  [
    "ラウンドの分割",
    {
      table: "round_events",
      owners: 2,
      call: (round) => ["select public.split_round($1)", [round.roundId]],
    },
  ],
  [
    "距離の追加",
    {
      table: "distance_events",
      owners: 2,
      call: (round) => [
        "select public.create_distance($1, $2, $3, 'b', 30, 12, 3, $4, true)",
        [randomUUID(), randomUUID(), round.roundId, TARGET_FACE_ID],
      ],
    },
  ],
  [
    "距離の変更",
    {
      table: "distance_events",
      owners: 2,
      call: (round) => [
        "select public.update_distance($1, $2, $3::jsonb)",
        [randomUUID(), round.distanceId, JSON.stringify({ distance: 50 })],
      ],
    },
  ],
  [
    "距離の削除",
    {
      table: "distance_events",
      owners: 2,
      call: (round) => [
        "select public.disable_distance($1, $2)",
        [randomUUID(), round.distanceId],
      ],
    },
  ],
  [
    "矢の取消",
    {
      table: "shot_events",
      owners: 2,
      call: (round) => [
        "select public.clear_shots($1::jsonb)",
        [
          JSON.stringify([
            {
              shot_event_id: randomUUID(),
              distance_id: round.distanceId,
              end_number: 1,
              shot_number: 1,
            },
          ]),
        ],
      ],
    },
  ],
];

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

  it.each(WRITES)(
    "%sがラウンドを保持して最初の挿入で止まっている間に本人のアカウント削除が始まっても、デッドロックせず両方が成功する",
    async (_name, write) => {
      // Given
      const users = await createLocalUsers(write.owners);
      createdUsers.push(...users);
      const round = await createSharedRound(users);
      const [sql, params] = write.call(round, users);

      // When
      const outcome = await withDbSessions(
        3,
        async ([holder, writer, purge]) => {
          await lockHistoryTable(holder, write.table);
          await beginAs(writer, users[0]);
          const writing = writer.client.query(sql, params).then(
            () => "ok",
            (error: { code: string }) => error.code,
          );
          await expectWaitingForLock(writer);
          await purge.client.query("begin");
          const purging = purge.client
            .query("select public.purge_account($1)", [users[0]])
            .then(
              () => "ok",
              (error: { code: string }) => error.code,
            );
          await expectBlockedBy(purge, writer);
          await holder.client.query("commit");
          const written = await writing;
          await writer.client.query("commit");
          const purged = await purging;
          await purge.client.query("commit");
          return { written, purged };
        },
      );

      // Then
      expect(outcome).toEqual({ written: "ok", purged: "ok" });
    },
  );
});
