import { beforeEach, describe, expect, it, vi } from "vitest";
import { FETCH_TIMEOUT_MS } from "@/action";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  appliedAll,
  drained,
  whenRound,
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

// 端末の一覧の入力中のラウンドのID。
const inProgressOf = (harness: Harness) =>
  harness.records.list()?.inProgress.map((round) => round.id);

describe("createMembership", () => {
  describe("外れる", () => {
    it("記録を複製せずに成功すると、(1)受け付けの知らせ (2)画面が渡した動き (3)動きが終わってから保持の終了 の順に行い、元のラウンドは取り直さない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const log: string[] = [];
      harness.onAccepted.mockImplementation(() => {
        log.push(`通知:${harness.records.round(roundId).kind}`);
      });

      const moving = Promise.withResolvers<void>();
      const onLeft = vi.fn((_newRoundId: string | null) => {
        log.push(`動き:${harness.records.round(roundId).kind}`);
        return moving.promise;
      });

      // When
      const leaving = harness.membership.leave(roundId, false, onLeft);
      await vi.waitFor(() => expect(onLeft).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve));
      log.push(`移る間:${harness.records.round(roundId).kind}`);
      moving.resolve();
      const outcome = await leaving;
      log.push(`後:${harness.records.round(roundId).kind}`);

      // Then
      expect(log).toEqual([
        "通知:shown",
        "動き:shown",
        "移る間:shown",
        "後:unready",
      ]);
      expect(onLeft).toHaveBeenCalledExactlyOnceWith(null);
      expect(outcome).toEqual(LEFT);
      expect(harness.rpc.mock.calls).toEqual([
        ["leave_round", { p_round_id: roundId }],
      ]);
      expect(harness.fetch.single.log).toEqual([roundId]);
      expect(harness.fetch.single.waiting).toHaveLength(0);
    });

    it("記録を複製して成功すると、受け付けの知らせ、新しいラウンドを渡した画面の動き、動きが終わってから保持の終了の順に行い、元のラウンドは取り直さずに新しいラウンドを取得する", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      const log: string[] = [];
      harness.onAccepted.mockImplementation(() => {
        log.push(`通知:${harness.records.round(roundId).kind}`);
      });
      const moving = Promise.withResolvers<void>();
      const onLeft = vi.fn((_newRoundId: string | null) => {
        log.push(`動き:${harness.records.round(roundId).kind}`);
        return moving.promise;
      });

      // When
      const leaving = harness.membership.leave(roundId, true, onLeft);
      await vi.waitFor(() => expect(onLeft).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve));
      log.push(`移る間:${harness.records.round(roundId).kind}`);
      moving.resolve();
      const outcome = await leaving;
      log.push(`後:${harness.records.round(roundId).kind}`);
      await harness.fetch.single.requested();

      // Then
      expect(log).toEqual([
        "通知:shown",
        "動き:shown",
        "移る間:shown",
        "後:unready",
      ]);
      expect(onLeft).toHaveBeenCalledExactlyOnceWith("round-new");
      expect(outcome.status).toBe("ok");
      expect(harness.rpc.mock.calls).toEqual([
        ["split_round", { p_round_id: roundId }],
      ]);
      expect(harness.fetch.single.log).toEqual([roundId, "round-new"]);
    });

    it("このタブに未送信の記録があれば、送り、確定してから分離を呼んで抜ける", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.records.changeConfig(roundId, { name: "未送信の名前" });
      await harness.send.requested();
      const onLeft = vi.fn();

      // When
      const leaving = harness.membership.leave(roundId, true, onLeft);
      await drained(harness);
      const calledBeforeSent = harness.called();
      harness.send.respond(appliedAll);
      const outcome = await leaving;

      // Then
      expect(calledBeforeSent).toEqual([]);
      expect(harness.called()).toEqual(["split_round"]);
      expect(outcome.status).toBe("ok");
      expect(onLeft).toHaveBeenCalledExactlyOnceWith("round-new");
    });

    it("送信の応答が無いまま取得の上限に達すると、失敗を返して記録を残し、後で送り終わっても抜ける要求を送らない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.records.changeConfig(roundId, { name: "未送信の名前" });
      await harness.send.requested();
      const onLeft = vi.fn();

      // When
      const leaving = harness.membership.leave(roundId, false, onLeft);
      await harness.clock.advanceAsync(FETCH_TIMEOUT_MS);
      const outcome = await leaving;
      const unsentAtTimeout = harness.records.hasUnsent(roundId);
      harness.send.respond(appliedAll);
      await whenRound(
        harness.records,
        roundId,
        () => !harness.records.hasUnsent(roundId),
      );
      await drained(harness);

      // Then
      expect(outcome).toEqual({ status: "error" });
      expect(unsentAtTimeout).toBe(true);
      expect(harness.called()).toEqual([]);
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("送信の応答が7秒後で抜ける要求の応答が無ければ、押してから10秒で失敗を返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.records.changeConfig(roundId, { name: "未送信の名前" });
      await harness.send.requested();
      harness.rpc.mockImplementationOnce(() => new Promise(() => {}));

      // When
      let outcome: unknown = null;
      void harness.membership.leave(roundId, false, vi.fn()).then((result) => {
        outcome = result;
      });
      await harness.clock.advanceAsync(7000);
      harness.send.respond(appliedAll);
      await vi.waitFor(() => expect(harness.called()).toEqual(["leave_round"]));
      await harness.clock.advanceAsync(2999);
      const before = outcome;
      await harness.clock.advanceAsync(1);

      // Then
      expect(before).toBeNull();
      expect(outcome).toEqual({ status: "error" });
    });

    it.each([
      ["サーバーの失敗", false, "leave_round", errored(500), "error"],
      ["応答が届かない", false, "leave_round", errored(0), "error"],
      [
        "効かなかった(サーバーにラウンドが無い)",
        false,
        "leave_round",
        ok({ applied: false, reason: "MISSING" }),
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
      "%sなら、保持をやめず、取り直しは待たずに裏で始めて結果を返し、動きは行わず、受け付けを1回知らせる",
      async (_case, keep, name, reply, status) => {
        // Given
        const harness = await createMembershipHarness({
          replies: { [name]: reply },
        });
        const roundId = await openRound(harness);
        const onLeft = vi.fn();

        // When
        const outcome = await harness.membership.leave(roundId, keep, onLeft);
        await harness.fetch.single.requested();

        // Then
        expect(harness.called()).toEqual([name]);
        expect(outcome.status).toBe(status);
        expect(harness.fetch.single.log).toEqual([roundId, roundId]);
        expect(onLeft).not.toHaveBeenCalled();
        expect(harness.onAccepted).toHaveBeenCalledOnce();
        expect(inProgressOf(harness)).toEqual([roundId]);
      },
    );

    it("記録を複製する指定でも、通信できなければ、送らず、取り直さず、通信できない結果を返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.connectivity.goOffline();
      harness.records.changeConfig(roundId, { name: "未送信の名前" });
      const onLeft = vi.fn();

      // When
      const outcome = await harness.membership.leave(roundId, true, onLeft);
      await drained(harness);

      // Then
      expect(outcome).toEqual({ status: "offline" });
      expect(harness.called()).toEqual([]);
      expect(harness.send.sent()).toEqual([]);
      expect(harness.records.hasUnsent(roundId)).toBe(true);
      expect(harness.fetch.single.log).toEqual([roundId]);
      expect(onLeft).not.toHaveBeenCalled();
      expect(harness.onAccepted).not.toHaveBeenCalled();
    });
  });

  describe("射手の番号を変える", () => {
    it("番号を外す指定を渡し、取り直しは待たずに裏で始めて返し、受け付けは知らせない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);

      // When
      const outcome = await harness.membership.setNumber(
        roundId,
        "user-2",
        null,
      );

      // Then
      expect(outcome.status).toBe("ok");
      expect(harness.fetch.single.log).toEqual([roundId, roundId]);
      expect(harness.rpc.mock.calls).toEqual([
        [
          "set_round_owner_number",
          { p_round_id: roundId, p_user_id: "user-2", p_shooter_number: null },
        ],
      ]);
      expect(harness.onAccepted).not.toHaveBeenCalled();
      expect(harness.fetch.single.waiting).toHaveLength(1);
    });

    it("取り直しが失敗しても、書き込みの結果をそのまま返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);

      // When
      const outcome = await harness.membership.setNumber(roundId, "user-2", 1);
      harness.fetch.single.respond({ status: "error" });

      // Then
      expect(outcome.status).toBe("ok");
    });

    it.each([
      ["サーバーの失敗", errored(500), { status: "error" }],
      [
        "権限がない(PT403。呼び出し元が所有者でない)",
        errored(403, "PT403"),
        { status: "ok", data: { applied: false, reason: "FORBIDDEN" } },
      ],
    ])(
      "書き込みが%sでも、取り直しは待たずに裏で始め、その結果を返す",
      async (_case, reply, expected) => {
        // Given
        const harness = await createMembershipHarness({
          replies: { set_round_owner_number: reply },
        });
        const roundId = await openRound(harness);

        // When
        const outcome = await harness.membership.setNumber(
          roundId,
          "user-2",
          1,
        );

        // Then
        expect(outcome).toMatchObject(expected);
        expect(harness.fetch.single.log).toEqual([roundId, roundId]);
      },
    );

    it("通信できなければ、送らず、取り直さず、通信できない結果を返す", async () => {
      // Given
      const harness = await createMembershipHarness();
      const roundId = await openRound(harness);
      harness.connectivity.goOffline();

      // When
      const outcome = await harness.membership.setNumber(roundId, "user-2", 1);

      // Then
      expect(outcome).toEqual({ status: "offline" });
      expect(harness.called()).toEqual([]);
      expect(harness.fetch.single.log).toEqual([roundId]);
    });
  });

  describe("作成の送り終わりを待つ操作", () => {
    const issued = ok([
      { code: "0123456789AB", expires_at: "2099-12-13T02:00:00.000Z" },
    ]);
    const operations = [
      [
        "招待コードの発行",
        "issue_round_invite_code",
        (harness: Harness, roundId: string) =>
          harness.membership.issueCode(roundId, 3600),
      ],
      [
        "射手の番号の変更",
        "set_round_owner_number",
        (harness: Harness, roundId: string) =>
          harness.membership.setNumber(roundId, "user-1", 2),
      ],
    ] as const;

    it.each(operations)(
      "%sは、端末で作ったラウンドの作成が未送信なら、作成が確定してから呼ぶ",
      async (_case, name, operate) => {
        // Given
        const harness = await createMembershipHarness({
          replies: { issue_round_invite_code: issued },
        });
        const { roundId } = harness.records.create({
          preset: null,
          roundDate: "2026-12-10",
        });
        await harness.send.requested();

        // When
        const operating = operate(harness, roundId);
        await drained(harness);
        const calledBeforeSent = harness.called();
        harness.send.respond(appliedAll);
        const outcome = await operating;

        // Then
        expect(calledBeforeSent).toEqual([]);
        expect(harness.called()).toEqual([name]);
        expect(outcome.status).toBe("ok");
      },
    );

    it.each(operations)(
      "%sは、作成が確定していれば、別の変更の送信の応答を待たずに呼ぶ",
      async (_case, name, operate) => {
        // Given
        const harness = await createMembershipHarness({
          replies: { issue_round_invite_code: issued },
        });
        const roundId = await openRound(harness);
        harness.records.changeConfig(roundId, { name: "未送信の名前" });
        await harness.send.requested();

        // When
        const outcome = await operate(harness, roundId);

        // Then
        expect(harness.called()).toEqual([name]);
        expect(outcome.status).toBe("ok");
        expect(harness.records.hasUnsent(roundId)).toBe(true);
      },
    );
  });

  describe("所有者のダイアログの取得", () => {
    it("ラウンドの取り直しを待たずに始める", async () => {
      // Given
      const harness = await createMembershipHarness();

      // When
      harness.membership.load("round-server");
      await harness.fetch.single.requested();

      // Then
      expect(harness.fetch.single.log).toEqual(["round-server"]);
    });
  });

  describe("通信の復帰", () => {
    it("オンラインなら直ちに、オフラインなら次の復帰で1回だけ、渡した動きを呼ぶ", async () => {
      // Given
      const harness = await createMembershipHarness();
      const online = vi.fn();
      const offline = vi.fn();

      // When
      harness.membership.whenOnline(online);
      harness.connectivity.goOffline();
      harness.membership.whenOnline(offline);

      // Then
      expect(online).toHaveBeenCalledOnce();
      expect(offline).not.toHaveBeenCalled();

      // When
      harness.connectivity.goOnline();
      harness.connectivity.goOffline();
      harness.connectivity.goOnline();

      // Then
      expect(offline).toHaveBeenCalledOnce();
    });
  });
});
