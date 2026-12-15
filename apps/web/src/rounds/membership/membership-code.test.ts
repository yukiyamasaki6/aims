import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createMembershipHarness,
  errored,
  ok,
} from "./membership-test-helpers";

beforeEach(async () => {
  await resetIndexedDb();
});

// 招待コードに一致するラウンドが無い拒否の理由。
const UNMATCHED = "round_invite_code_unmatched";

const ISSUED = [
  { code: "0123456789AB", expires_at: "2026-12-13T02:00:00+00:00" },
];

describe("共有コードの操作", () => {
  describe("issueCode", () => {
    it("成功すると、応答のコードと期限を返し、所有者・履歴キャッシュを更新しない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { issue_round_invite_code: ok(ISSUED) },
      });
      const changed = vi.fn();
      harness.membership.onAccessChanged(changed);
      // When
      const result = await harness.membership.issueCode("round-server", 86_400);
      // Then
      expect(result).toMatchObject({
        status: "ok",
        data: {
          code: "0123456789AB",
          expiresAt: "2026-12-13T02:00:00+00:00",
        },
      });
      expect(harness.rpc).toHaveBeenCalledExactlyOnceWith(
        "issue_round_invite_code",
        { p_round_id: "round-server", p_valid_seconds: 86_400 },
      );
      expect(harness.fetch.single.log).toEqual([]);
      expect(changed).not.toHaveBeenCalled();
    });

    it.each([
      ["通常エラー", errored(500)],
      ["主キーの違反(先に発行済み)", errored(409, "23505")],
      [
        "権限がない(PT403。所有者でない、サーバーにないラウンド)",
        errored(403, "PT403"),
      ],
      [
        "名前が未設定の拒否(PT409)",
        errored(409, "PT409", "round_invite_issuer_unnamed"),
      ],
    ])("%sは、失敗にする", async (_name, reply) => {
      // Given
      const harness = await createMembershipHarness({
        replies: { issue_round_invite_code: reply },
      });
      // When
      const result = await harness.membership.issueCode("round-server", 86_400);
      // Then
      expect(result).toEqual({ status: "error" });
    });

    it("offlineなら送信しない", async () => {
      // Given
      const harness = await createMembershipHarness();
      harness.connectivity.goOffline();
      // When
      const result = await harness.membership.issueCode("round-server", 86_400);
      // Then
      expect(result).toEqual({ status: "offline" });
      expect(harness.rpc).not.toHaveBeenCalled();
    });

    it("時間切れは失敗にし、書込みを再送しない", async () => {
      // Given
      const harness = await createMembershipHarness();
      const sent = new Promise<void>((resolve) => {
        harness.rpc.mockImplementationOnce(() => {
          resolve();
          return new Promise(() => {});
        });
      });
      const changing = harness.membership.issueCode("round-server", 86_400);
      await sent;
      // When
      await harness.clock.advanceAsync(60_000);
      const result = await changing;
      // Then
      expect(result).toEqual({ status: "error" });
      expect(harness.rpc).toHaveBeenCalledOnce();
    });
  });

  describe("deleteCode", () => {
    it("成功すると、内容の無い成功を返し、所有者・履歴キャッシュを更新しない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { delete_round_invite_code: ok(null) },
      });
      const changed = vi.fn();
      harness.membership.onAccessChanged(changed);
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toMatchObject({ status: "ok", data: null });
      expect(harness.rpc).toHaveBeenCalledExactlyOnceWith(
        "delete_round_invite_code",
        { p_round_id: "round-server" },
      );
      expect(changed).not.toHaveBeenCalled();
    });

    it("失敗なら失敗を返す", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { delete_round_invite_code: errored(500) },
      });
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toEqual({ status: "error" });
    });

    it("offlineなら送信しない", async () => {
      // Given
      const harness = await createMembershipHarness();
      harness.connectivity.goOffline();
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toEqual({ status: "offline" });
      expect(harness.rpc).not.toHaveBeenCalled();
    });
  });

  it("権限がない(PT403)無効化も、ほかの失敗と同じ失敗にし、ラウンドを取り直さない", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { delete_round_invite_code: errored(403, "PT403") },
    });
    // When
    const result = await harness.membership.deleteCode("round-server");
    // Then
    expect(result).toEqual({ status: "error" });
    expect(harness.fetch.single.log).toEqual([]);
  });
});

describe("コードで参加", () => {
  it("渡されたコードをそのまま(正規化は参加の画面が行う)送る", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { join_round: ok("completed-round") },
    });
    // When
    const result = await harness.membership.join("ABCDEFGH0111");
    // Then
    expect(harness.rpc).toHaveBeenCalledExactlyOnceWith("join_round", {
      p_invite_code: "ABCDEFGH0111",
    });
    expect(result).toMatchObject({
      status: "ok",
      data: { matched: true, value: "completed-round" },
    });
    expect(harness.fetch.single.log).toEqual([]);
  });

  it.each([
    ["一致なし", errored(409, "PT409", UNMATCHED), "unmatched"],
    [
      "名前が未設定の拒否(PT409。一致なしと区別する)",
      errored(409, "PT409", "round_joiner_unnamed"),
      "error",
    ],
    ["予期しない失敗", errored(500, "XX000", "unexpected"), "error"],
  ])("%sは、その結果にして通知しない", async (_name, reply, expected) => {
    // Given
    const harness = await createMembershipHarness({
      replies: { join_round: reply },
    });
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.join("ABCDEFGH0111");
    // Then
    expect(result).toMatchObject(
      expected === "unmatched"
        ? { status: "ok", data: { matched: false } }
        : { status: "error" },
    );
    expect(changes).not.toHaveBeenCalled();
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

  it("渡されたコードで照会して招待の先を返し、アクセス変更の通知も、ラウンドの取得も、未送信の記録も起こさない", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { lookup_round_invite: ok([row]) },
    });
    const changes = vi.fn();
    harness.membership.onAccessChanged(changes);
    // When
    const result = await harness.membership.lookupInvite("ABCDEFGH0111");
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
      errored(409, "PT409", UNMATCHED),
      { status: "ok", userId: expect.any(String), data: { matched: false } },
    ],
    [
      "一致なし以外の拒否(PT409)",
      errored(409, "PT409", "round_joiner_unnamed"),
      { status: "error" },
    ],
    [
      "予期しない失敗",
      errored(500, "XX000", "unexpected"),
      { status: "error" },
    ],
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
