import { describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { DbResponse } from "@/server";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createTeams, type Teams } from "./teams";
import { NO_MATCH_REFUSAL, ok, SOLE_ADMIN_REFUSAL } from "./teams-test-helpers";

const refused = (
  code: string,
  status: number,
  message: string,
): DbResponse => ({
  data: null,
  error: { code, message },
  status,
});

// 全ての口が同じ応答を返す接続で組み立てる。送った問い合わせと手続きを、そのまま観測する。
function setupRaw(respond: () => Promise<DbResponse> = async () => ok()) {
  const database = {
    select: vi.fn(respond),
    selectRpc: vi.fn(respond),
    update: vi.fn(respond),
    delete: vi.fn(respond),
    rpc: vi.fn(respond),
  };
  const connectivity = createFakeConnectivity();
  const teams = createTeams({
    database: database as unknown as Parameters<
      typeof createTeams
    >[0]["database"],
    content: createContentFetcher({
      sessionReader: createFakeSignedInReader([
        { status: "authenticated", userId: "u-1" },
      ]).sessionReader,
      connectivity,
      clock: createManualClock(),
    }),
    pageNavigation: createFakePageNavigation().pageNavigation,
    connectivity,
  });
  return { teams, database, connectivity };
}

type Run = (teams: Teams) => Promise<{ status: string }>;
type Sent = { method: "select" | "update" | "rpc"; args: unknown[] };

const rpc = (name: string, args: object): Sent => ({
  method: "rpc",
  args: [name, args],
});

// 口ごとの、呼ぶ問い合わせか手続きと、成功の応答の内容。
const calls: [string, Run, Sent, unknown][] = [
  [
    "所属するチームの読み込み",
    (g) => g.loadTeams(),
    { method: "select", args: [{ table: "teams", columns: "id, name" }] },
    [],
  ],
  [
    "チームの読み込み",
    (g) => g.loadTeam("t-1"),
    {
      method: "select",
      args: [
        {
          table: "teams",
          columns:
            "id, name, team_invites(code, expires_at), team_members(user_id, role, users(name))",
          filters: [{ op: "eq", column: "id", value: "t-1" }],
          single: "maybe",
        },
      ],
    },
    null,
  ],
  [
    "メンバーの照会",
    (g) => g.fetchPeople(),
    {
      method: "select",
      args: [
        {
          table: "teams",
          columns: "id, name, team_members(user_id, users(name))",
        },
      ],
    },
    [],
  ],
  [
    "チームの作成",
    (g) => g.createTeam("朝練"),
    rpc("create_team", { p_name: "朝練" }),
    "t-9",
  ],
  [
    "招待の照会",
    (g) => g.lookupInvite("0123456789AB"),
    rpc("lookup_team_invite", { p_invite_code: "0123456789AB" }),
    [{ name: "朝練", admin_names: ["佐藤"], member_count: 3 }],
  ],
  [
    "加入",
    (g) => g.joinTeam("0123456789AB"),
    rpc("join_team", { p_invite_code: "0123456789AB" }),
    "t-9",
  ],
  [
    "チーム名の変更",
    (g) => g.renameTeam("t-1", "夜練"),
    rpc("rename_team", { p_team_id: "t-1", p_name: "夜練" }),
    null,
  ],
  [
    "チームの削除",
    (g) => g.deleteTeam("t-1"),
    rpc("delete_team", { p_team_id: "t-1" }),
    null,
  ],
  [
    "招待コードの発行",
    (g) => g.issueInviteCode("t-1", 604_800),
    rpc("issue_team_invite_code", {
      p_team_id: "t-1",
      p_valid_seconds: 604_800,
    }),
    [{ code: "0123456789AB", expires_at: "2026-12-13T02:00:00+00:00" }],
  ],
  [
    "招待コードの削除",
    (g) => g.deleteInviteCode("t-1"),
    rpc("delete_team_invite_code", { p_team_id: "t-1" }),
    null,
  ],
  [
    "脱退",
    (g) => g.leaveTeam("t-1"),
    rpc("remove_team_member", { p_team_id: "t-1", p_user_id: "u-1" }),
    null,
  ],
  [
    "メンバーを外す",
    (g) => g.removeMember("t-1", "u-2"),
    rpc("remove_team_member", { p_team_id: "t-1", p_user_id: "u-2" }),
    null,
  ],
  [
    "権限を管理者にする変更",
    (g) => g.setMemberRole("t-1", "u-2", "admin"),
    rpc("set_team_member_role", {
      p_team_id: "t-1",
      p_user_id: "u-2",
      p_role: "admin",
    }),
    null,
  ],
  [
    "権限をメンバーにする変更",
    (g) => g.setMemberRole("t-1", "u-2", "member"),
    rpc("set_team_member_role", {
      p_team_id: "t-1",
      p_user_id: "u-2",
      p_role: "member",
    }),
    null,
  ],
];

describe("createTeams", () => {
  describe("問い合わせと手続き", () => {
    it.each(calls)(
      "%sは、決められた問い合わせか手続きを1回だけ呼ぶ",
      async (_name, run, sent, data) => {
        // Given
        const { teams, database } = setupRaw(async () => ok(data));

        // When
        const result = await run(teams);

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

    it("読み込みは、失敗の応答をerrorにする", async () => {
      // Given
      const { teams } = setupRaw(async () => refused("42501", 403, "denied"));

      // When
      const result = await teams.loadTeams();

      // Then
      expect(result).toEqual({ status: "error" });
    });
  });

  describe("書き込みの拒否", () => {
    it("管理者の検査の拒否(23514、team_admin_required)を、届いたsole-adminの結果にする", async () => {
      // Given
      const { teams } = setupRaw(async () => SOLE_ADMIN_REFUSAL);

      // When
      const result = await teams.leaveTeam("t-1");

      // Then
      expect(result).toEqual({ status: "sole-admin" });
    });

    it("招待コードの発行の23505(先に発行済み)は、ほかの失敗と同じerrorにする", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        refused("23505", 409, "duplicate key value"),
      );

      // When
      const result = await teams.issueInviteCode("t-1", 604_800);

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it("招待コードの発行は、無期限をnullのまま渡し、無期限の期限をnullで受ける", async () => {
      // Given
      const { teams, database } = setupRaw(async () =>
        ok([{ code: "0123456789AB", expires_at: null }]),
      );

      // When
      const result = await teams.issueInviteCode("t-1", null);

      // Then
      expect(result).toMatchObject({
        status: "ok",
        data: { code: "0123456789AB", expiresAt: null },
      });
      expect(database.rpc).toHaveBeenCalledExactlyOnceWith(
        "issue_team_invite_code",
        { p_team_id: "t-1", p_valid_seconds: null },
      );
    });

    it("文言の違う23514の拒否(表の検査の違反)は、errorにする", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        refused("23514", 400, "new row violates check constraint"),
      );

      // When
      const result = await teams.renameTeam("t-1", "");

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it.each<[string, Run]>([
      ["照会", (g) => g.lookupInvite("CODE")],
      ["加入", (g) => g.joinTeam("CODE")],
    ])(
      "%sは、一致なしの拒否(PT409、team_invite_code_unmatched)を、届いた一致なしの結果にする",
      async (_name, run) => {
        // Given
        const { teams } = setupRaw(async () => NO_MATCH_REFUSAL);

        // When
        const result = await run(teams);

        // Then
        expect(result).toEqual({
          status: "ok",
          userId: "u-1",
          data: { matched: false },
        });
      },
    );

    it.each<[string, Run, DbResponse]>([
      [
        "加入の、名前を決めていない拒否",
        (g) => g.joinTeam("CODE"),
        refused("PT409", 409, "team_joiner_unnamed"),
      ],
      [
        "照会の、予期しない失敗",
        (g) => g.lookupInvite("CODE"),
        refused("XX000", 500, "failed"),
      ],
    ])("%sは、errorにする", async (_name, run, response) => {
      // Given
      const { teams } = setupRaw(async () => response);

      // When
      const result = await run(teams);

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it.each<[string, Run]>([
      ["照会", (g) => g.lookupInvite("CODE")],
      ["加入", (g) => g.joinTeam("CODE")],
    ])("%sが届かなければ、offlineにする", async (_name, run) => {
      // Given
      const { teams, connectivity } = setupRaw(async () => {
        connectivity.goOffline();
        return { data: null, error: { message: "fetch failed" }, status: 0 };
      });

      // When
      const result = await run(teams);

      // Then
      expect(result).toEqual({ status: "offline" });
    });

    it("加入以外は、一致なしと同じ拒否もerrorにする", async () => {
      // Given
      const { teams } = setupRaw(async () => NO_MATCH_REFUSAL);

      // When
      const result = await teams.renameTeam("t-1", "夜練");

      // Then
      expect(result).toEqual({ status: "error" });
    });
  });

  describe("成功の応答の内容", () => {
    it("一覧の読み込みは、チームを名前の昇順の配列で返す", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        ok([
          { id: "t-2", name: "ゆうれん" },
          { id: "t-1", name: "あされん" },
        ]),
      );

      // When
      const result = await teams.loadTeams();

      // Then
      expect(result).toEqual({
        status: "ok",
        userId: "u-1",
        data: [
          { id: "t-1", name: "あされん" },
          { id: "t-2", name: "ゆうれん" },
        ],
      });
    });

    it("チームの読み込みは、確かめた利用者を自分にし、行をチームの値に写し、メンバーを名前の昇順に並べる", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        ok({
          id: "t-1",
          name: "朝練",
          team_invites: {
            code: "0123456789AB",
            expires_at: "2026-12-13T02:00:00+00:00",
          },
          team_members: [
            { user_id: "u-2", role: "admin", users: { name: "わたなべ" } },
            { user_id: "u-1", role: "member", users: { name: "あおき" } },
          ],
        }),
      );

      // When
      const result = await teams.loadTeam("t-1");

      // Then
      expect(result).toEqual({
        status: "ok",
        userId: "u-1",
        data: {
          selfId: "u-1",
          team: {
            id: "t-1",
            name: "朝練",
            invite: {
              code: "0123456789AB",
              expiresAt: "2026-12-13T02:00:00+00:00",
            },
            members: [
              { userId: "u-1", name: "あおき", role: "member" },
              { userId: "u-2", name: "わたなべ", role: "admin" },
            ],
          },
        },
      });
    });

    it.each([
      ["期限のない招待コード", { code: "0123456789AB", expires_at: null }],
      ["招待コードの行が無い(読む人が管理者でない)チーム", null],
    ])(
      "チームの読み込みは、%sを、そのまま期限なし・コードなしの値に写す",
      async (_name, invite) => {
        // Given
        const { teams } = setupRaw(async () =>
          ok({
            id: "t-1",
            name: "朝練",
            team_invites: invite,
            team_members: [],
          }),
        );

        // When
        const result = await teams.loadTeam("t-1");

        // Then
        expect(result).toMatchObject({
          status: "ok",
          data: {
            team: {
              invite: invite && { code: invite.code, expiresAt: null },
            },
          },
        });
      },
    );

    it("読めないチームは、nullの成功にする", async () => {
      // Given
      const { teams } = setupRaw(async () => ok(null));

      // When
      const result = await teams.loadTeam("t-1");

      // Then
      expect(result).toEqual({ status: "ok", data: null, userId: "u-1" });
    });

    it("作成は、返ったチームのIDを返す", async () => {
      // Given
      const { teams } = setupRaw(async () => ok("t-9"));

      // When
      const result = await teams.createTeam("朝練");

      // Then
      expect(result).toEqual({ status: "ok", data: "t-9" });
    });

    it("加入は、参加したチームのIDを返す", async () => {
      // Given
      const { teams } = setupRaw(async () => ok("t-9"));

      // When
      const result = await teams.joinTeam("CODE");

      // Then
      expect(result).toEqual({
        status: "ok",
        userId: "u-1",
        data: { matched: true, value: "t-9" },
      });
    });

    it("照会は、チームの名前、管理者の名前、メンバーの人数を返す", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        ok([{ name: "朝練", admin_names: ["佐藤", "鈴木"], member_count: 3 }]),
      );

      // When
      const result = await teams.lookupInvite("CODE");

      // Then
      expect(result).toEqual({
        status: "ok",
        userId: "u-1",
        data: {
          matched: true,
          value: {
            name: "朝練",
            adminNames: ["佐藤", "鈴木"],
            memberCount: 3,
          },
        },
      });
    });

    it.each<[string, string, Run]>([
      ["照会", "lookup_team_invite", (g) => g.lookupInvite("ABCDEFGH0111")],
      ["加入", "join_team", (g) => g.joinTeam("ABCDEFGH0111")],
    ])(
      "%sは、渡されたコードをそのまま(正規化は参加の画面が行う)渡す",
      async (_name, procedure, run) => {
        // Given
        const { teams, database } = setupRaw(async () =>
          ok([{ name: "", admin_names: [], member_count: 0 }]),
        );

        // When
        await run(teams);

        // Then
        expect(database.rpc).toHaveBeenCalledExactlyOnceWith(procedure, {
          p_invite_code: "ABCDEFGH0111",
        });
      },
    );
  });

  describe("メンバーの照会", () => {
    it("確かめた利用者を自分にして、所属するチームごとのメンバーを、チーム名の昇順・自分が先頭の並びで返す", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        ok([
          {
            id: "t-2",
            name: "夜練",
            team_members: [
              { user_id: "u-3", users: { name: "かとう" } },
              { user_id: "u-2", users: { name: "あおき" } },
              { user_id: "u-1", users: { name: "わたなべ" } },
            ],
          },
          {
            id: "t-1",
            name: "朝練",
            team_members: [{ user_id: "u-1", users: { name: "わたなべ" } }],
          },
        ]),
      );

      // When
      const result = await teams.fetchPeople();

      // Then
      expect(result).toEqual({
        status: "ok",
        userId: "u-1",
        data: {
          selfId: "u-1",
          teams: [
            {
              id: "t-1",
              name: "朝練",
              members: [{ id: "u-1", name: "わたなべ" }],
            },
            {
              id: "t-2",
              name: "夜練",
              members: [
                { id: "u-1", name: "わたなべ" },
                { id: "u-2", name: "あおき" },
                { id: "u-3", name: "かとう" },
              ],
            },
          ],
        },
      });
    });
  });
});
