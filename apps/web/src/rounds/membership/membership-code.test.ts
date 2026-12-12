import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import { flush } from "../ledger/round-records-test-helpers";
import {
  createMembershipHarness,
  errored,
  ok,
  openRound,
} from "./membership-test-helpers";

beforeEach(async () => {
  await resetIndexedDb();
});

const ISSUED = [
  { code: "0123456789AB", expires_at: "2026-12-13T02:00:00+00:00" },
];

describe("共有コードの操作", () => {
  describe("issueCode", () => {
    it("成功すると、応答のコードと期限を返し、コードを読み直さず、所有者・履歴キャッシュを更新しない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { issue_round_invite_code: ok(ISSUED) },
      });
      const changed = vi.fn();
      harness.membership.onAccessChanged(changed);
      // When
      const result = await harness.membership.issueCode("round-server", 86_400);
      // Then
      expect(result).toEqual({
        write: { status: "ok", data: "done" },
        code: {
          status: "ok",
          data: {
            code: "0123456789AB",
            expiresAt: "2026-12-13T02:00:00+00:00",
          },
        },
      });
      expect(harness.called()).toEqual(["issue_round_invite_code"]);
      expect(harness.select).not.toHaveBeenCalled();
      expect(harness.fetch.single.log).toEqual([]);
      expect(changed).not.toHaveBeenCalled();
    });

    it.each([
      ["通常エラー", errored(500)],
      ["主キーの違反(先に発行済み)", errored(409, "23505")],
    ])("%sは、失敗にし、コードを読み直さない", async (_name, reply) => {
      // Given
      const harness = await createMembershipHarness({
        replies: { issue_round_invite_code: reply },
      });
      // When
      const result = await harness.membership.issueCode("round-server", 86_400);
      // Then
      expect(result).toEqual({ write: { status: "error" }, code: null });
      expect(harness.select).not.toHaveBeenCalled();
    });

    it("offlineなら送信もコード取得も行わない", async () => {
      // Given
      const harness = await createMembershipHarness();
      harness.connectivity.goOffline();
      // When
      const result = await harness.membership.issueCode("round-server", 86_400);
      // Then
      expect(result).toEqual({ write: { status: "offline" }, code: null });
      expect(harness.rpc).not.toHaveBeenCalled();
      expect(harness.select).not.toHaveBeenCalled();
    });

    it("時間切れは失敗にし、書込みを再送しない", async () => {
      // Given
      const harness = await createMembershipHarness();
      harness.rpc.mockReturnValueOnce(new Promise(() => {}));
      const changing = harness.membership.issueCode("round-server", 86_400);
      await flush();
      // When
      await harness.clock.advanceAsync(60_000);
      const result = await changing;
      // Then
      expect(result).toEqual({ write: { status: "error" }, code: null });
      expect(harness.rpc).toHaveBeenCalledOnce();
    });
  });

  describe("deleteCode", () => {
    it("成功すると、コードなしを返し、コードを読み直さず、所有者・履歴キャッシュを更新しない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { delete_round_invite_code: ok(null) },
      });
      const changed = vi.fn();
      harness.membership.onAccessChanged(changed);
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toMatchObject({
        write: { status: "ok", data: "done" },
        code: { status: "ok", data: null },
      });
      expect(harness.called()).toMatchObject(["delete_round_invite_code"]);
      expect(harness.select).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    });

    it("失敗なら、コードを変えず、コードを読み直さない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { delete_round_invite_code: errored(500) },
      });
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toEqual({ write: { status: "error" }, code: null });
      expect(harness.select).not.toHaveBeenCalled();
    });

    it("offlineなら送信もコード取得も行わない", async () => {
      // Given
      const harness = await createMembershipHarness();
      harness.connectivity.goOffline();
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toEqual({ write: { status: "offline" }, code: null });
      expect(harness.rpc).not.toHaveBeenCalled();
      expect(harness.select).not.toHaveBeenCalled();
    });
  });

  it("権限がない(PT403)無効化なら、ラウンドの再取得を待たずに裏で始め、コードなしと、書き込みの届いた結果を返す", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { delete_round_invite_code: errored(403, "PT403") },
    });
    // When
    const result = await harness.membership.deleteCode("round-server");
    // Then
    expect(result.write).toMatchObject({ status: "ok", data: "forbidden" });
    expect(result.code).toEqual({ status: "ok", data: null });
    expect(harness.fetch.single.log).toEqual(["round-server"]);
    expect(harness.select).not.toHaveBeenCalled();
  });

  it("コード取得の失敗後も番号を変更できる", async () => {
    // Given
    const harness = await createMembershipHarness({ codeReply: errored(500) });
    const roundId = await openRound(harness);
    await harness.membership.loadCode(roundId);
    // When
    const result = await harness.membership.setNumber(roundId, "user-2", 2);
    // Then
    expect(result.write.status).toBe("ok");
    expect(harness.called()).toEqual(["set_round_owner_number"]);
  });
});

describe("コードで参加", () => {
  it.each([
    ["abcd-efgh-oil1", "ABCDEFGH0111"],
    ["   ", "   "],
    ["---", ""],
  ])("原文%sを正規化し%sで送る", async (raw, normalized) => {
    // Given
    const harness = await createMembershipHarness({
      replies: { join_round: ok("completed-round") },
    });
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.join(raw);
    // Then
    expect(harness.rpc).toHaveBeenCalledExactlyOnceWith("join_round", {
      p_invite_code: normalized,
    });
    expect(result).toMatchObject({
      status: "ok",
      data: { matched: true, value: "completed-round" },
    });
    expect(changes).toHaveBeenCalledOnce();
    expect(harness.fetch.single.log).toEqual([]);
  });

  it("結果不明でもアクセス変更を通知する", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { join_round: errored(0) },
    });
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.join("0123456789AB");
    // Then
    expect(result).toEqual({ status: "error" });
    expect(changes).toHaveBeenCalledOnce();
  });

  it("offlineなら送信と通知を行わない", async () => {
    // Given
    const harness = await createMembershipHarness();
    harness.connectivity.goOffline();
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.join("0123456789AB");
    // Then
    expect(result).toEqual({ status: "offline" });
    expect(harness.rpc).not.toHaveBeenCalled();
    expect(changes).not.toHaveBeenCalled();
  });
});

describe("招待の照会", () => {
  const row = {
    name: "秋の記録会",
    date: "2026-10-01",
    owner_names: ["佐藤", "鈴木"],
  };

  it("正規化したコードで照会して招待の先を返し、アクセス変更の通知も、ラウンドの取得も、未送信の記録も起こさない", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { lookup_round_invite: ok([row]) },
    });
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.lookupInvite("abcd-efgh-oil1");
    // Then
    expect(harness.rpc).toHaveBeenCalledExactlyOnceWith("lookup_round_invite", {
      p_invite_code: "ABCDEFGH0111",
    });
    expect(result).toMatchObject({
      status: "ok",
      data: {
        matched: true,
        value: {
          name: "秋の記録会",
          date: "2026-10-01",
          ownerNames: ["佐藤", "鈴木"],
        },
      },
    });
    expect(changes).not.toHaveBeenCalled();
    expect(harness.fetch.single.log).toEqual([]);
    expect(harness.records.hasUnsent("round-server")).toBe(false);
  });

  it.each([
    [
      "一致なし",
      {
        data: null,
        error: { code: "PT409", message: "round_invite_code_unmatched" },
        status: 409,
      },
      { status: "ok", userId: expect.any(String), data: { matched: false } },
    ],
    ["予期しない失敗", errored(500), { status: "error" }],
  ])("%sは、その結果にして通知しない", async (_name, reply, expected) => {
    // Given
    const harness = await createMembershipHarness({
      replies: { lookup_round_invite: reply },
    });
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.lookupInvite("0123456789AB");
    // Then
    expect(result).toEqual(expected);
    expect(changes).not.toHaveBeenCalled();
  });

  it("offlineなら送らない", async () => {
    // Given
    const harness = await createMembershipHarness();
    harness.connectivity.goOffline();
    // When
    const result = await harness.membership.lookupInvite("0123456789AB");
    // Then
    expect(result).toEqual({ status: "offline" });
    expect(harness.rpc).not.toHaveBeenCalled();
  });
});
