import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  fetched,
  flush,
  serverRound,
} from "../ledger/round-records-test-helpers";
import {
  createMembershipHarness,
  errored,
  ok,
  openRound,
} from "./membership-test-helpers";

type Harness = Awaited<ReturnType<typeof createMembershipHarness>>;

// 外れる操作が効いた結果。成功には、通信に使った利用者が付く。
const LEFT = {
  status: "ok",
  data: { applied: true, reason: null },
  userId: "user-1",
};

beforeEach(async () => {
  await resetIndexedDb();
});

// 読める範囲が変わった通知の回数を数える。
function countAccessChanges(harness: Harness) {
  const listener = vi.fn();
  harness.membership.onAccessChanged(listener);
  return listener;
}

// 端末の一覧の入力中のラウンドのID。
const inProgressOf = (harness: Harness) =>
  harness.records.list()?.inProgress.map((round) => round.id);

describe("createMembership", () => {
  describe("外れる", () => {
    it("記録を複製せずに成功すると、(1)通知 (2)画面が渡した動き (3)保持の終了 の順に行い、(4)取り直しは待たずに始める", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const log: string[] = [];
      harness.membership.onAccessChanged(() =>
        log.push(`通知:${harness.records.round(roundId).kind}`),
      );

      const onLeft = vi.fn(() =>
        log.push(`動き:${harness.records.round(roundId).kind}`),
      );

      // When
      const outcome = await harness.membership.leave(roundId, false, onLeft);
      log.push(`後:${harness.records.round(roundId).kind}`);

      // Then
      expect(log).toEqual(["通知:shown", "動き:shown", "後:unready"]);
      expect(onLeft).toHaveBeenCalledExactlyOnceWith(null);
      expect(outcome).toEqual({ write: LEFT });
      expect(harness.called()).toEqual(["leave_round"]);
      expect(harness.fetch.single.log).toEqual([roundId, roundId]);
      expect(harness.fetch.single.waiting).toHaveLength(1);
    });

    it("記録を複製して成功すると、通知、新しいラウンドを渡した画面の動き、保持の終了の順に行い、元の取り直しに続けて新しいラウンドを取得する", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const log: string[] = [];
      harness.membership.onAccessChanged(() =>
        log.push(`通知:${harness.records.round(roundId).kind}`),
      );
      const onLeft = vi.fn(() =>
        log.push(`動き:${harness.records.round(roundId).kind}`),
      );

      // When
      const outcome = await harness.membership.leave(roundId, true, onLeft);
      log.push(`後:${harness.records.round(roundId).kind}`);
      await flush();

      // Then
      expect(log).toEqual(["通知:shown", "動き:shown", "後:unready"]);
      expect(onLeft).toHaveBeenCalledExactlyOnceWith("round-new");
      expect(outcome.write.status).toBe("ok");
      expect(harness.called()).toEqual(["split_round"]);
      expect(harness.fetch.single.log).toEqual([roundId, roundId, "round-new"]);
    });

    it("成功すると、取り直しの結果に依らず、ホームの一覧から消え、読めるラウンドは取り直しで読むだけになる", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      await harness.membership.leave(roundId, false, () => {});
      const removed = inProgressOf(harness);

      // When
      harness.fetch.single.respond(
        fetched(serverRound({ owners: ["user-2"] })),
      );
      await flush();

      // Then
      expect(removed).toEqual([]);
      expect(inProgressOf(harness)).toEqual([]);
      const view = harness.records.round(roundId);
      expect(view.kind === "shown" && view.state.readOnly).toBe(true);
    });

    it("成功した後の取り直しが失敗しても、ホームの一覧に戻らない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      await harness.membership.leave(roundId, false, () => {});

      // When
      harness.fetch.single.respond({ status: "error" });
      await flush();

      // Then
      expect(inProgressOf(harness)).toEqual([]);
      expect(harness.records.round(roundId).kind).toBe("unready");
    });

    it("記録を複製する指定でも、このタブに未送信の記録があれば、送らずに理由を返し、動きも通知も保持の終了もしない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.records.changeConfig(roundId, { name: "未送信の名前" });
      const changes = countAccessChanges(harness);
      const onLeft = vi.fn();

      // When
      const outcome = await harness.membership.leave(roundId, true, onLeft);

      // Then
      expect(outcome).toEqual({
        write: {
          status: "ok",
          data: { applied: false, reason: "UNSENT_RECORDS" },
        },
      });
      expect(harness.called()).toEqual([]);
      expect(onLeft).not.toHaveBeenCalled();
      expect(changes).not.toHaveBeenCalled();
      expect(harness.records.round(roundId).kind).toBe("shown");
    });

    it.each([
      ["サーバーの失敗", false, "leave_round", errored(500), "error"],
      ["応答が届かない", false, "leave_round", errored(0), "error"],
      [
        "効かなかった(ほかに所有者がいない)",
        false,
        "leave_round",
        ok({ applied: false, reason: "FORBIDDEN" }),
        "ok",
      ],
      [
        "記録を複製する分離の拒否(PT403)",
        true,
        "split_round",
        errored(403, "PT403"),
        "ok",
      ],
    ])(
      "%sなら、保持をやめず、取り直しは待たずに裏で始めて結果を返し、動きと通知を行わない",
      async (_case, keep, name, reply, status) => {
        // Given
        const harness = await createMembershipHarness({
          replies: { [name]: reply },
        });
        const roundId = await openRound(harness);
        const changes = countAccessChanges(harness);
        const onLeft = vi.fn();

        // When
        const outcome = await harness.membership.leave(roundId, keep, onLeft);
        await flush();

        // Then
        expect(harness.called()).toEqual([name]);
        expect(outcome.write.status).toBe(status);
        expect(harness.fetch.single.log).toEqual([roundId, roundId]);
        expect(onLeft).not.toHaveBeenCalled();
        expect(changes).not.toHaveBeenCalled();
        expect(inProgressOf(harness)).toEqual([roundId]);
      },
    );

    it("記録を複製する指定でも、通信できなければ、送らず、取り直さず、通信できない結果を返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.connectivity.goOffline();
      const onLeft = vi.fn();

      // When
      const outcome = await harness.membership.leave(roundId, true, onLeft);

      // Then
      expect(outcome).toEqual({ write: { status: "offline" } });
      expect(harness.called()).toEqual([]);
      expect(harness.fetch.single.log).toEqual([roundId]);
      expect(onLeft).not.toHaveBeenCalled();
    });
  });

  describe("射手の番号を変える", () => {
    it("番号を外す指定を渡し、取り直しは待たずに裏で始めて返し、読める範囲が変わったとは知らせない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const changes = countAccessChanges(harness);

      // When
      const outcome = await harness.membership.setNumber(
        roundId,
        "user-2",
        null,
      );

      // Then
      expect(outcome.write.status).toBe("ok");
      expect(harness.fetch.single.log).toEqual([roundId, roundId]);
      expect(harness.rpc.mock.calls).toEqual([
        [
          "set_round_owner_number",
          { p_round_id: roundId, p_user_id: "user-2", p_shooter_number: null },
        ],
      ]);
      expect(changes).not.toHaveBeenCalled();
      expect(harness.fetch.single.waiting).toHaveLength(1);
    });

    it("取り直しが失敗しても、書き込みの結果をそのまま返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);

      // When
      const outcome = await harness.membership.setNumber(roundId, "user-2", 1);
      harness.fetch.single.respond({ status: "error" });
      await flush();

      // Then
      expect(outcome.write.status).toBe("ok");
    });

    it("書き込みが失敗しても、取り直しは待たずに裏で始め、失敗の結果を返す", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { set_round_owner_number: errored(500) },
      });
      const roundId = await openRound(harness);

      // When
      const outcome = await harness.membership.setNumber(roundId, "user-2", 1);

      // Then
      expect(outcome.write).toEqual({ status: "error" });
      expect(harness.fetch.single.log).toEqual([roundId, roundId]);
    });

    it("通信できなければ、送らず、取り直さず、通信できない結果を返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.connectivity.goOffline();

      // When
      const outcome = await harness.membership.setNumber(roundId, "user-2", 1);

      // Then
      expect(outcome).toEqual({ write: { status: "offline" } });
      expect(harness.called()).toEqual([]);
      expect(harness.fetch.single.log).toEqual([roundId]);
    });
  });

  describe("所有者のダイアログの取得", () => {
    it.each([
      ["見つからない", fetched(null), "ok"],
      ["通信できない", { status: "offline" } as const, "offline"],
      ["失敗", { status: "error" } as const, "error"],
    ])(
      "ラウンドの取り直しが%sなら、取得の結果は%sである",
      async (_case, reply, expected) => {
        // Given
        const harness = await createMembershipHarness();
        const loading = harness.membership.load("round-server");
        await flush();

        // When
        harness.fetch.single.respond(reply);
        const result = await loading;

        // Then
        expect(result.status).toBe(expected);
      },
    );
  });

  describe("通知の購読", () => {
    it("購読をやめると、知らされない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const listener = vi.fn();
      harness.membership.onAccessChanged(listener)();

      // When
      await harness.membership.leave(roundId, false, () => {});

      // Then
      expect(listener).not.toHaveBeenCalled();
    });
  });
});
