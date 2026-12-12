import { describe, expect, it, vi } from "vitest";
import type { DbResponse } from "@/server";
import { createMemberQueries, type MembershipDatabase } from "./member-queries";

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });
const error = (code: string, message: string): DbResponse => ({
  data: null,
  error: { code, message },
  status: 409,
});
function setup(response: DbResponse = ok({ applied: true })) {
  const rpc = vi.fn(async (_name: string, _args: object) => response);
  const select = vi.fn(async (_query: object) => response);
  return {
    queries: createMemberQueries({
      rpc,
      select,
    } as unknown as MembershipDatabase),
    rpc,
    select,
  };
}
type Queries = ReturnType<typeof createMemberQueries>;
type Call = (queries: Queries) => Promise<unknown>;
const issue: Call = (q) => q.issueCode("round-1", 86_400);
const remove: Call = (q) => q.deleteCode("round-1");

describe("createMemberQueries", () => {
  it.each<[string, Call, object]>([
    [
      "issue_round_invite_code",
      issue,
      { p_round_id: "round-1", p_valid_seconds: 86_400 },
    ],
    ["delete_round_invite_code", remove, { p_round_id: "round-1" }],
    [
      "join_round",
      (q) => q.join("0123456789AB"),
      { p_invite_code: "0123456789AB" },
    ],
    [
      "lookup_round_invite",
      (q) => q.lookup("0123456789AB"),
      { p_invite_code: "0123456789AB" },
    ],
    [
      "set_round_owner_number",
      (q) => q.setNumber("round-1", "user-2", null),
      { p_round_id: "round-1", p_user_id: "user-2", p_shooter_number: null },
    ],
    [
      "set_round_owner_number",
      (q) => q.setNumber("round-1", "user-2", 3),
      { p_round_id: "round-1", p_user_id: "user-2", p_shooter_number: 3 },
    ],
    ["leave_round", (q) => q.leave("round-1"), { p_round_id: "round-1" }],
    ["split_round", (q) => q.split("round-1"), { p_round_id: "round-1" }],
  ])("%sを対応する引数で1回呼ぶ", async (name, call, args) => {
    // Given
    const { queries, rpc } = setup(ok([{ owner_names: [] }]));
    // When
    await call(queries);
    // Then
    expect(rpc).toHaveBeenCalledExactlyOnceWith(name, args);
  });

  it("発行の成功は、応答のコードと期限を返す", async () => {
    // Given
    const { queries } = setup(
      ok([{ code: "0123456789AB", expires_at: "2026-12-13T02:00:00+00:00" }]),
    );
    // When
    const result = await queries.issueCode("round-1", 86_400);
    // Then
    expect(result).toEqual({
      status: "ok",
      data: { code: "0123456789AB", expiresAt: "2026-12-13T02:00:00+00:00" },
    });
  });

  it("発行が主キーの違反(先に発行済み)でも、ほかの失敗と同じ失敗にする", async () => {
    // Given
    const { queries } = setup(error("23505", "duplicate key"));
    // When
    const result = await queries.issueCode("round-1", 86_400);
    // Then
    expect(result).toEqual({ status: "failed" });
  });

  it("発行のPT403(所有者でない、サーバーにないラウンド)は失敗にする", async () => {
    // Given
    const { queries } = setup(error("PT403", "forbidden"));
    // When
    const result = await queries.issueCode("round-1", 86_400);
    // Then
    expect(result).toEqual({ status: "failed" });
  });

  it("無効化のPT403は、取り直しに委ねる結果(forbidden)にする", async () => {
    // Given
    const { queries } = setup(error("PT403", "forbidden"));
    // When
    const result = await queries.deleteCode("round-1");
    // Then
    expect(result).toEqual({ status: "ok", data: "forbidden" });
  });

  it("参加成功では返されたround IDを返す", async () => {
    // Given
    const { queries } = setup(ok("round-2"));
    // When
    const result = await queries.join("0123456789AB");
    // Then
    expect(result).toEqual({
      status: "ok",
      data: { matched: true, value: "round-2" },
    });
  });

  it("照会の成功では、名前・日付・所有者名を返す", async () => {
    // Given
    const { queries } = setup(
      ok([{ name: "", date: "2026-10-01", owner_names: ["佐藤", "鈴木"] }]),
    );
    // When
    const result = await queries.lookup("0123456789AB");
    // Then
    expect(result).toEqual({
      status: "ok",
      data: {
        matched: true,
        value: {
          name: "",
          date: "2026-10-01",
          ownerNames: ["佐藤", "鈴木"],
        },
      },
    });
  });

  it.each<[string, Call]>([
    ["参加", (q) => q.join("unknown")],
    ["照会", (q) => q.lookup("unknown")],
  ])("%sのunmatchedは入力不一致へ分類する", async (_name, call) => {
    // Given
    const { queries } = setup(error("PT409", "round_invite_code_unmatched"));
    // When
    const result = await call(queries);
    // Then
    expect(result).toEqual({ status: "ok", data: { matched: false } });
  });

  it.each<[Call, string, string]>([
    [issue, "PT409", "round_invite_issuer_unnamed"],
    [(q) => q.join("code"), "PT409", "round_joiner_unnamed"],
    [(q) => q.join("code"), "XX000", "unexpected"],
    [(q) => q.lookup("code"), "PT403", "lookup_round_invite_forbidden"],
    [(q) => q.lookup("code"), "XX000", "unexpected"],
  ])(
    "名前未設定と予期しない拒否は通常の失敗にする",
    async (call, code, message) => {
      // Given
      const { queries } = setup(error(code, message));
      // When
      const result = await call(queries);
      // Then
      expect(result).toEqual({ status: "failed" });
    },
  );

  it.each([
    [
      { code: "0123456789AB", expires_at: "2026-12-13T02:00:00+00:00" },
      { code: "0123456789AB", expiresAt: "2026-12-13T02:00:00+00:00" },
    ],
    [null, null],
  ])("コード照会で取得値かコードなしを返す", async (row, expected) => {
    // Given
    const { queries, select } = setup(ok(row));
    // When
    const result = await queries.loadCode("round-1");
    // Then
    expect(result).toEqual({ status: "ok", data: expected });
    expect(select).toHaveBeenCalledExactlyOnceWith({
      table: "round_invites",
      columns: "code, expires_at",
      filters: [{ op: "eq", column: "round_id", value: "round-1" }],
      single: "maybe",
    });
  });

  it("コード照会の失敗をコードなしに変換しない", async () => {
    // Given
    const { queries } = setup(error("XX000", "failed"));
    // When
    const result = await queries.loadCode("round-1");
    // Then
    expect(result).toEqual({ status: "failed" });
  });
});
