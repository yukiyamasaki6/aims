import { describe, expect, it, vi } from "vitest";
import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import type { TeamGateway } from "../application/team-commands";
import {
  createSupabaseTeamGateway,
  type TeamsDbSchema,
} from "./supabase-team-gateway";

const ok = (data: unknown = null): DbResponse => ({
  data,
  error: null,
  status: 200,
});
const refused = (
  code: string | undefined,
  status = 400,
  message = "refused",
): DbResponse => ({
  data: null,
  error: { code, message },
  status,
});

function setup(respond: () => Promise<DbResponse> = async () => ok()) {
  const database = {
    select: vi.fn(respond),
    update: vi.fn(respond),
    delete: vi.fn(respond),
    rpc: vi.fn(respond),
  };
  const gateway = createSupabaseTeamGateway(
    database as unknown as DatabaseGateway<TeamsDbSchema>,
  );
  return { gateway, database };
}

type Run = (gateway: TeamGateway) => Promise<{ status: string }>;
type Sent = { method: "select" | "update" | "rpc"; args: unknown[] };

const rpc = (name: string, args: object): Sent => ({
  method: "rpc",
  args: [name, args],
});

const calls: [string, Run, Sent][] = [
  [
    "利用者の名前の読み込み",
    (g) => g.userName("u-1"),
    {
      method: "select",
      args: [
        {
          table: "users",
          columns: "name",
          filters: [{ op: "eq", column: "id", value: "u-1" }],
          single: "maybe",
        },
      ],
    },
  ],
  [
    "所属するチームの読み込み",
    (g) => g.teams(),
    { method: "select", args: [{ table: "teams", columns: "id, name" }] },
  ],
  [
    "チームの読み込み",
    (g) => g.team("t-1"),
    {
      method: "select",
      args: [
        {
          table: "teams",
          columns:
            "id, name, team_invites(code), team_members(user_id, role, users(name))",
          filters: [{ op: "eq", column: "id", value: "t-1" }],
          single: "maybe",
        },
      ],
    },
  ],
  [
    "利用者の名前の更新",
    (g) => g.updateUserName("u-1", "佐藤"),
    {
      method: "update",
      args: [
        {
          table: "users",
          values: { name: "佐藤" },
          filters: [{ op: "eq", column: "id", value: "u-1" }],
        },
      ],
    },
  ],
  [
    "チームの作成",
    (g) => g.createTeam("朝練"),
    rpc("create_team", { p_name: "朝練" }),
  ],
  [
    "加入",
    (g) => g.joinTeam(" CODE "),
    rpc("join_team", { p_invite_code: " CODE " }),
  ],
  [
    "チーム名の変更",
    (g) => g.renameTeam("t-1", "夜練"),
    rpc("rename_team", { p_team_id: "t-1", p_name: "夜練" }),
  ],
  [
    "チームの削除",
    (g) => g.deleteTeam("t-1"),
    rpc("delete_team", { p_team_id: "t-1" }),
  ],
  [
    "招待コードの発行",
    (g) => g.issueInviteCode("t-1"),
    rpc("issue_team_invite_code", { p_team_id: "t-1" }),
  ],
  [
    "招待コードの削除",
    (g) => g.deleteInviteCode("t-1"),
    rpc("delete_team_invite_code", { p_team_id: "t-1" }),
  ],
  [
    "メンバーを外す",
    (g) => g.removeMember("t-1", "u-2"),
    rpc("remove_team_member", { p_team_id: "t-1", p_user_id: "u-2" }),
  ],
  [
    "権限を管理者にする変更",
    (g) => g.setMemberRole("t-1", "u-2", "admin"),
    rpc("set_team_member_role", {
      p_team_id: "t-1",
      p_user_id: "u-2",
      p_role: "admin",
    }),
  ],
  [
    "権限をメンバーにする変更",
    (g) => g.setMemberRole("t-1", "u-2", "member"),
    rpc("set_team_member_role", {
      p_team_id: "t-1",
      p_user_id: "u-2",
      p_role: "member",
    }),
  ],
];

describe("createSupabaseTeamGateway", () => {
  it.each(calls)(
    "%sは、決められた問い合わせか手続きを1回だけ呼ぶ",
    async (_name, run, sent) => {
      // Given
      const { gateway, database } = setup();

      // When
      const result = await run(gateway);

      // Then
      expect(result.status).toBe("ok");
      expect(database[sent.method]).toHaveBeenCalledExactlyOnceWith(
        ...sent.args,
      );
      const total = Object.values(database).reduce(
        (count, method) => count + method.mock.calls.length,
        0,
      );
      expect(total).toBe(1);
    },
  );

  // 失敗の種類の分け方は、共有の手順(db-response-outcome.test.ts)で確かめる。ここでは、失敗の応答を失敗の結果にすることを確かめる。
  it.each(calls)("%sは、失敗の応答を失敗の結果にする", async (_name, run) => {
    // Given
    const { gateway } = setup(async () => refused("42501", 403));

    // When
    const result = await run(gateway);

    // Then
    expect(result).toEqual({ status: "failed" });
  });

  describe("書き込みの拒否", () => {
    const writes = calls.slice(3);

    it.each(writes)(
      "%sは、管理者の検査の拒否(23514、team_admin_required)を、届いたsole-adminの結果にする",
      async (_name, run) => {
        // Given
        const { gateway } = setup(async () =>
          refused("23514", 400, "team_admin_required"),
        );

        // When
        const result = await run(gateway);

        // Then
        expect(result).toEqual({
          status: "ok",
          data: { status: "sole-admin" },
        });
      },
    );

    it("文言の違う23514の拒否(表の検査の違反)は、失敗にする", async () => {
      // Given
      const { gateway } = setup(async () =>
        refused("23514", 400, "new row violates check constraint"),
      );

      // When
      const result = await gateway.renameTeam("t-1", "");

      // Then
      expect(result).toEqual({ status: "failed" });
    });

    it("加入は、一致なしの拒否(PT409、team_invite_code_unmatched)を、届いたno-matchの結果にする", async () => {
      // Given
      const { gateway } = setup(async () =>
        refused("PT409", 409, "team_invite_code_unmatched"),
      );

      // When
      const result = await gateway.joinTeam("CODE");

      // Then
      expect(result).toEqual({ status: "ok", data: { status: "no-match" } });
    });

    it("加入の、名前を決めていない拒否(PT409、team_joiner_unnamed)は、失敗にする", async () => {
      // Given
      const { gateway } = setup(async () =>
        refused("PT409", 409, "team_joiner_unnamed"),
      );

      // When
      const result = await gateway.joinTeam("CODE");

      // Then
      expect(result).toEqual({ status: "failed" });
    });

    it("加入以外は、PT403の拒否を失敗にする", async () => {
      // Given
      const { gateway } = setup(async () =>
        refused("PT403", 403, "rename_team_forbidden"),
      );

      // When
      const result = await gateway.renameTeam("t-1", "夜練");

      // Then
      expect(result).toEqual({ status: "failed" });
    });
  });

  describe("成功の応答の内容", () => {
    it.each<[string, unknown, string | null]>([
      ["名前を決めた行", { name: "佐藤" }, "佐藤"],
      ["名前を決めていない行", { name: null }, null],
      ["行が無い", null, null],
    ])(
      "利用者の名前の読み込みは、%sなら%sを返す",
      async (_name, row, expected) => {
        // Given
        const { gateway } = setup(async () => ok(row));

        // When
        const result = await gateway.userName("u-1");

        // Then
        expect(result).toEqual({ status: "ok", data: expected });
      },
    );

    it("チームの読み込みは、行が無ければnull(見つからない)を返す", async () => {
      // Given
      const { gateway } = setup(async () => ok(null));

      // When
      const result = await gateway.team("t-1");

      // Then
      expect(result).toEqual({ status: "ok", data: null });
    });

    it.each([
      ["招待コードの行がある", { code: "0123456789AB" }],
      ["招待コードがnull", null],
    ])("チームの読み込みは、%s行をそのまま返す", async (_name, invite) => {
      // Given
      const row = {
        id: "t-1",
        name: "朝練",
        team_invites: invite,
        team_members: [
          { user_id: "u-1", role: "admin", users: { name: "佐藤" } },
        ],
      };
      const { gateway } = setup(async () => ok(row));

      // When
      const result = await gateway.team("t-1");

      // Then
      expect(result).toEqual({ status: "ok", data: row });
    });

    it.each<[string, Run]>([
      ["作成", (g) => g.createTeam("朝練")],
      ["加入", (g) => g.joinTeam("CODE")],
    ])("%sは、返ったチームのIDを返す", async (_name, run) => {
      // Given
      const { gateway } = setup(async () => ok("t-9"));

      // When
      const result = await run(gateway);

      // Then
      expect(result).toEqual({
        status: "ok",
        data: { status: "ok", data: "t-9" },
      });
    });
  });
});
