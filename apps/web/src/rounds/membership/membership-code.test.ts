import { beforeEach, describe, expect, it } from "vitest";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import { fetched, serverRound } from "../ledger/round-records-test-helpers";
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
    it("成功すると、応答のコードと期限を返し、所有者を取り直さず、受け付けを知らせない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { issue_round_invite_code: ok(ISSUED) },
      });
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
      expect(harness.onAccepted).not.toHaveBeenCalled();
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
  });

  describe("deleteCode", () => {
    it("成功すると、内容の無い成功を返し、所有者を取り直さず、受け付けを知らせない", async () => {
      // Given
      const harness = await createMembershipHarness({
        replies: { delete_round_invite_code: ok(null) },
      });
      // When
      const result = await harness.membership.deleteCode("round-server");
      // Then
      expect(result).toMatchObject({ status: "ok", data: null });
      expect(harness.rpc).toHaveBeenCalledExactlyOnceWith(
        "delete_round_invite_code",
        { p_round_id: "round-server" },
      );
      expect(harness.onAccepted).not.toHaveBeenCalled();
    });
  });
});

describe("コードで参加", () => {
  it("渡されたコードをそのまま(正規化は参加の画面が行う)送り、受け付けは取り直しを待たずに1回知らせ、参加したラウンドの取り直しに失敗しても参加は成功とする", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { join_round: ok("completed-round") },
    });
    // When
    const joining = harness.membership.join("ABCDEFGH0111");
    await harness.fetch.single.requested();
    const acceptedWhileFetching = harness.onAccepted.mock.calls.length;
    harness.fetch.single.respond({ status: "error" });
    const result = await joining;
    // Then
    expect(acceptedWhileFetching).toBe(1);
    expect(harness.onAccepted).toHaveBeenCalledOnce();
    expect(harness.rpc).toHaveBeenCalledExactlyOnceWith("join_round", {
      p_invite_code: "ABCDEFGH0111",
    });
    expect(result).toMatchObject({
      status: "ok",
      data: { matched: true, value: "completed-round" },
    });
  });

  it("通信できなければ、送らず、受け付けを知らせない", async () => {
    // Given
    const harness = await createMembershipHarness();
    harness.connectivity.goOffline();
    // When
    const result = await harness.membership.join("ABCDEFGH0111");
    // Then
    expect(result).toEqual({ status: "offline" });
    expect(harness.called()).toEqual([]);
    expect(harness.onAccepted).not.toHaveBeenCalled();
  });

  it("成功すると、参加したラウンドを1回取り直し、届いてから結果を返す", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { join_round: ok("round-server") },
    });
    const kindAtReturn = harness.membership
      .join("ABCDEFGH0111")
      .then(() => harness.records.round("round-server").kind);
    await harness.fetch.single.requested();
    // When
    harness.fetch.single.respond(fetched(serverRound()));
    // Then
    expect(await kindAtReturn).toBe("shown");
    expect(harness.fetch.single.log).toEqual(["round-server"]);
  });

  it.each([
    ["一致なし", errored(409, "PT409", UNMATCHED), "unmatched"],
    [
      "名前が未設定の拒否(PT409。一致なしと区別する)",
      errored(409, "PT409", "round_joiner_unnamed"),
      "error",
    ],
    ["予期しない失敗", errored(500, "XX000", "unexpected"), "error"],
  ])(
    "%sは、その結果にして、受け付けを1回知らせる",
    async (_name, reply, expected) => {
      // Given
      const harness = await createMembershipHarness({
        replies: { join_round: reply },
      });
      // When
      const result = await harness.membership.join("ABCDEFGH0111");
      // Then
      expect(result).toMatchObject(
        expected === "unmatched"
          ? { status: "ok", data: { matched: false } }
          : { status: "error" },
      );
      expect(harness.onAccepted).toHaveBeenCalledOnce();
    },
  );
});

describe("招待の照会", () => {
  const row = {
    name: "秋の記録会",
    date: "2026-10-01",
    owner_names: ["佐藤", "鈴木"],
  };

  it("渡されたコードで照会して招待の先を返し、受け付けの知らせも、ラウンドの取得も、未送信の記録も起こさない", async () => {
    // Given
    const harness = await createMembershipHarness({
      replies: { lookup_round_invite: ok([row]) },
    });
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
    expect(harness.onAccepted).not.toHaveBeenCalled();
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
  ])(
    "%sは、その結果にして、受け付けを知らせない",
    async (_name, reply, expected) => {
      // Given
      const harness = await createMembershipHarness({
        replies: { lookup_round_invite: reply },
      });
      // When
      const result = await harness.membership.lookupInvite("0123456789AB");
      // Then
      expect(result).toEqual(expected);
      expect(harness.onAccepted).not.toHaveBeenCalled();
    },
  );
});
