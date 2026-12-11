import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import type { People } from "@/teams";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  fetched,
  flush,
  serverRound,
  USER,
} from "../ledger/round-records-test-helpers";
import {
  APPLIED,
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
    it("成功すると、(1)通知 (2)画面が渡した動き (3)保持の終了 の順に行い、(4)取り直しは待たずに始める", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const log: string[] = [];
      harness.membership.onAccessChanged(() =>
        log.push(`通知:${harness.records.round(roundId).kind}`),
      );

      // When
      const outcome = await harness.membership.leave(roundId, () =>
        log.push(`動き:${harness.records.round(roundId).kind}`),
      );
      log.push(`後:${harness.records.round(roundId).kind}`);

      // Then
      expect(log).toEqual(["通知:shown", "動き:shown", "後:unready"]);
      expect(outcome).toEqual({ write: LEFT, refresh: null });
      expect(harness.called()).toEqual(["leave_round"]);
      expect(harness.fetch.single.log).toEqual([roundId, roundId]);
      expect(harness.fetch.single.waiting).toHaveLength(1);
    });

    it("成功すると、取り直しの結果に依らず、ホームの一覧から消え、読めるラウンドは取り直しで読むだけになる", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      await harness.membership.leave(roundId, () => {});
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
      await harness.membership.leave(roundId, () => {});

      // When
      harness.fetch.single.respond({ status: "error" });
      await flush();

      // Then
      expect(inProgressOf(harness)).toEqual([]);
      expect(harness.records.round(roundId).kind).toBe("unready");
    });

    it("このタブに未送信の記録があれば、送らずに理由を返し、動きも通知も保持の終了もしない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.records.changeConfig(roundId, { name: "未送信の名前" });
      const changes = countAccessChanges(harness);
      const onLeft = vi.fn();

      // When
      const outcome = await harness.membership.leave(roundId, onLeft);

      // Then
      expect(outcome).toEqual({
        write: {
          status: "ok",
          data: { applied: false, reason: "UNSENT_RECORDS" },
        },
        refresh: null,
      });
      expect(harness.called()).toEqual([]);
      expect(onLeft).not.toHaveBeenCalled();
      expect(changes).not.toHaveBeenCalled();
      expect(harness.records.round(roundId).kind).toBe("shown");
    });

    it.each([
      ["サーバーの失敗", errored(500)],
      ["応答が届かない", errored(0)],
      [
        "効かなかった(ほかに所有者がいない)",
        ok({ applied: false, reason: "FORBIDDEN" }),
      ],
    ])(
      "%sなら、保持をやめず、取り直しを待って結果とともに返し、動きと通知を行わない",
      async (_case, reply) => {
        // Given
        const harness = await createMembershipHarness({
          replies: { leave_round: reply },
        });
        const roundId = await openRound(harness);
        const changes = countAccessChanges(harness);
        const onLeft = vi.fn();
        const leaving = harness.membership.leave(roundId, onLeft);
        await flush();

        // When
        harness.fetch.single.respond(fetched(serverRound()));
        const outcome = await leaving;

        // Then
        expect(outcome.refresh).toBe("ok");
        expect(onLeft).not.toHaveBeenCalled();
        expect(changes).not.toHaveBeenCalled();
        expect(inProgressOf(harness)).toEqual([roundId]);
      },
    );

    it("通信できなければ、送らず、取り直さず、通信できない結果を返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.connectivity.goOffline();
      const onLeft = vi.fn();

      // When
      const outcome = await harness.membership.leave(roundId, onLeft);

      // Then
      expect(outcome).toEqual({ write: { status: "offline" }, refresh: null });
      expect(harness.called()).toEqual([]);
      expect(harness.fetch.single.log).toEqual([roundId]);
      expect(onLeft).not.toHaveBeenCalled();
    });
  });

  describe("所有者を加える・追加を取り消す", () => {
    it("効いたら、読める範囲が変わったことを知らせ、ラウンドを取り直し、追加を取り消せる所有者を返す", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { cancellable_round_owner_ids: ok(["user-3"]) },
      });
      const roundId = await openRound(harness);
      const changes = countAccessChanges(harness);
      const adding = harness.membership.addOwner(roundId, "user-3");
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const outcome = await adding;

      // Then
      expect(outcome).toEqual({
        write: { status: "ok", data: APPLIED.data, userId: "user-1" },
        refresh: "ok",
        cancellableIds: ["user-3"],
      });
      expect(changes).toHaveBeenCalledOnce();
      expect(harness.rpc.mock.calls).toEqual([
        ["add_round_owner", { p_round_id: roundId, p_user_id: "user-3" }],
        ["cancellable_round_owner_ids", { p_round_id: roundId }],
      ]);
    });

    it("追加の取り消しも、効いたら知らせ、取り直す", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { cancellable_round_owner_ids: ok([]) },
      });
      const roundId = await openRound(harness);
      const changes = countAccessChanges(harness);
      const cancelling = harness.membership.cancelAddition(roundId, "user-2");
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const outcome = await cancelling;

      // Then
      expect(outcome.cancellableIds).toEqual([]);
      expect(changes).toHaveBeenCalledOnce();
      expect(harness.called()[0]).toBe("cancel_round_owner_addition");
    });

    it("サーバーの失敗でも、効いたことがあるため、知らせてラウンドを取り直す", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { add_round_owner: errored(500) },
      });
      const roundId = await openRound(harness);
      const changes = countAccessChanges(harness);
      const adding = harness.membership.addOwner(roundId, "user-3");
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const outcome = await adding;

      // Then
      expect(outcome.write).toEqual({ status: "error" });
      expect(outcome.refresh).toBe("ok");
      expect(changes).toHaveBeenCalledOnce();
    });

    it("通信できなければ、送らず、知らせず、取り直さない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.connectivity.goOffline();
      const changes = countAccessChanges(harness);

      // When
      const outcome = await harness.membership.addOwner(roundId, "user-3");

      // Then
      expect(outcome).toEqual({ write: { status: "offline" }, refresh: null });
      expect(harness.called()).toEqual([]);
      expect(changes).not.toHaveBeenCalled();
    });

    it("取り直しが失敗すれば、追加を取り消せる所有者を取得し直さない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const adding = harness.membership.addOwner(roundId, "user-3");
      await flush();

      // When
      harness.fetch.single.respond({ status: "error" });
      const outcome = await adding;

      // Then
      expect(outcome.refresh).toBe("error");
      expect(harness.called()).toEqual(["add_round_owner"]);
    });

    it("追加を取り消せる所有者の取得だけが失敗すれば、その失敗を取り直しの結果にする", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { cancellable_round_owner_ids: errored(500) },
      });
      const roundId = await openRound(harness);
      const adding = harness.membership.addOwner(roundId, "user-3");
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const outcome = await adding;

      // Then
      expect(outcome).toEqual({
        write: { status: "ok", data: APPLIED.data, userId: "user-1" },
        refresh: "error",
      });
    });
  });

  describe("射手の番号を変える", () => {
    it("番号を外す指定を渡し、取り直しを待って返し、読める範囲が変わったとは知らせない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const changes = countAccessChanges(harness);
      const setting = harness.membership.setNumber(roundId, "user-2", null);
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const outcome = await setting;

      // Then
      expect(outcome.refresh).toBe("ok");
      expect(harness.rpc.mock.calls).toEqual([
        [
          "set_round_owner_number",
          { p_round_id: roundId, p_user_id: "user-2", p_shooter_number: null },
        ],
      ]);
      expect(changes).not.toHaveBeenCalled();
    });
  });

  describe("所有者のダイアログの取得", () => {
    const people: FetchResult<People> = {
      status: "ok",
      data: { selfId: USER, teams: [] },
    };

    it("ラウンドを取り直し、チームのメンバーと追加を取り消せる所有者を返す", async () => {
      // Given
      const harness = await createMembershipHarness({
        people,
        replies: { cancellable_round_owner_ids: ok(["user-2"]) },
      });
      const loading = harness.membership.load("round-server");
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const result = await loading;

      // Then
      expect(result).toEqual({
        status: "ok",
        data: { people: people.data, cancellableIds: ["user-2"] },
      });
    });

    it.each([
      ["見つからない", fetched(null), "ok"],
      ["通信できない", { status: "offline" } as const, "offline"],
      ["失敗", { status: "error" } as const, "error"],
    ])(
      "ラウンドの取り直しが%sなら、取得の結果は%sである",
      async (_case, reply, expected) => {
        // Given
        const harness = await createMembershipHarness({ people });
        const loading = harness.membership.load("round-server");
        await flush();

        // When
        harness.fetch.single.respond(reply);
        const result = await loading;

        // Then
        expect(result.status).toBe(expected);
      },
    );

    it.each([
      ["チームのメンバーの照会", { status: "offline" } as const, {}],
      [
        "追加を取り消せる所有者の取得",
        people,
        { cancellable_round_owner_ids: errored(500) },
      ],
    ])("%sが失敗なら、その失敗を返す", async (_case, peopleResult, replies) => {
      // Given
      const harness = await createMembershipHarness({
        people: peopleResult,
        replies,
      });
      const loading = harness.membership.load("round-server");
      await flush();

      // When
      harness.fetch.single.respond(fetched(serverRound()));
      const result = await loading;

      // Then
      expect(result.status).not.toBe("ok");
    });
  });

  describe("通知の購読と通信の復帰", () => {
    it("購読をやめると、知らされない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const listener = vi.fn();
      harness.membership.onAccessChanged(listener)();

      // When
      await harness.membership.leave(roundId, () => {});

      // Then
      expect(listener).not.toHaveBeenCalled();
    });

    it("オフラインの間は、通信が戻ったときに1回だけ合図を呼ぶ", async () => {
      // Given
      const harness = await createMembershipHarness();
      harness.connectivity.goOffline();
      const listener = vi.fn();
      harness.membership.whenOnline(listener);

      // When
      harness.connectivity.goOnline();
      harness.connectivity.goOffline();
      harness.connectivity.goOnline();

      // Then
      expect(listener).toHaveBeenCalledOnce();
    });
  });
});
