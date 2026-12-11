import { describe, expect, it, vi } from "vitest";
import { createContentFetcher, type SessionReading } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { DbResponse } from "@/server";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createTeams, type Teams } from "./teams";
import {
  createTeamsRig,
  NO_MATCH_REFUSAL,
  ok,
  SOLE_ADMIN_REFUSAL,
  TEAM_ID,
} from "./teams-test-helpers";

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
function setupRaw(
  respond: () => Promise<DbResponse> = async () => ok(),
  reading: SessionReading = { status: "authenticated", userId: "u-1" },
) {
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
      sessionReader: createFakeSignedInReader([reading]).sessionReader,
      connectivity,
      clock: createManualClock(),
    }),
    pageNavigation: createFakePageNavigation().pageNavigation,
    connectivity,
  });
  return { teams, database };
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
    "ユーザー名の読み込み",
    (g) => g.loadUserName(),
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
    { name: "佐藤" },
  ],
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
            "id, name, team_invites(code), team_members(user_id, role, users(name))",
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
    "ユーザー名の変更",
    (g) => g.changeUserName("佐藤"),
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
    null,
  ],
  [
    "チームの作成",
    (g) => g.createTeam("朝練"),
    rpc("create_team", { p_name: "朝練" }),
    "t-9",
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
    (g) => g.issueInviteCode("t-1"),
    rpc("issue_team_invite_code", { p_team_id: "t-1" }),
    null,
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

// 書き込みの口(ユーザー名の変更より後)。
const writes = calls.slice(4);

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

    it.each(calls)("%sは、失敗の応答をerrorにする", async (_name, run) => {
      // Given
      const { teams } = setupRaw(async () => refused("42501", 403, "denied"));

      // When
      const result = await run(teams);

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it.each(calls)(
      "%sは、通信できなければofflineにし、問い合わせない",
      async (_name, run) => {
        // Given
        const rig = createTeamsRig({ offline: true });

        // When
        const result = await run(rig.teams);

        // Then
        expect(result).toEqual({ status: "offline" });
        expect(rig.readCount() + rig.writeCount()).toBe(0);
      },
    );

    it.each(calls)(
      "%sは、サインインしていなければ送らずにerrorにする",
      async (_name, run) => {
        // Given
        const { teams, database } = setupRaw(undefined, {
          status: "unauthenticated",
        });

        // When
        const result = await run(teams);

        // Then
        expect(result).toEqual({ status: "error" });
        expect(database.select).not.toHaveBeenCalled();
        expect(database.update).not.toHaveBeenCalled();
        expect(database.rpc).not.toHaveBeenCalled();
      },
    );
  });

  describe("書き込みの拒否", () => {
    it.each(writes)(
      "%sは、管理者の検査の拒否(23514、team_admin_required)を、届いたsole-adminの結果にする",
      async (_name, run) => {
        // Given
        const { teams } = setupRaw(async () => SOLE_ADMIN_REFUSAL);

        // When
        const result = await run(teams);

        // Then
        expect(result).toEqual({ status: "sole-admin" });
      },
    );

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

    it("加入は、一致なしの拒否(PT409、team_invite_code_unmatched)を、届いたno-matchの結果にする", async () => {
      // Given
      const { teams } = setupRaw(async () => NO_MATCH_REFUSAL);

      // When
      const result = await teams.joinTeam("CODE");

      // Then
      expect(result).toEqual({ status: "no-match" });
    });

    it("加入の、名前を決めていない拒否(PT409、team_joiner_unnamed)は、errorにする", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        refused("PT409", 409, "team_joiner_unnamed"),
      );

      // When
      const result = await teams.joinTeam("CODE");

      // Then
      expect(result).toEqual({ status: "error" });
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
    it.each<[string, unknown, string | null]>([
      ["名前を決めた行", { name: "佐藤" }, "佐藤"],
      ["名前を決めていない行", { name: null }, null],
      ["行が無い", null, null],
    ])(
      "ユーザー名の読み込みは、%sなら%sを返す",
      async (_name, row, expected) => {
        // Given
        const { teams } = setupRaw(async () => ok(row));

        // When
        const result = await teams.loadUserName();

        // Then
        expect(result).toEqual({ status: "ok", data: expected, userId: "u-1" });
      },
    );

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

    it("チームの読み込みは、確かめた利用者を自分にし、行をチームの値に写す", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        ok({
          id: "t-1",
          name: "朝練",
          team_invites: { code: "0123456789AB" },
          team_members: [
            { user_id: "u-1", role: "admin", users: { name: "佐藤" } },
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
            inviteCode: "0123456789AB",
            members: [{ userId: "u-1", name: "佐藤", role: "admin" }],
          },
        },
      });
    });

    it("読めないチームは、nullの成功にする", async () => {
      // Given
      const { teams } = setupRaw(async () => ok(null));

      // When
      const result = await teams.loadTeam("t-1");

      // Then
      expect(result).toEqual({ status: "ok", data: null, userId: "u-1" });
    });

    it.each<[string, Run]>([
      ["作成", (g) => g.createTeam("朝練")],
      ["加入", (g) => g.joinTeam("CODE")],
    ])("%sは、返ったチームのIDを返す", async (_name, run) => {
      // Given
      const { teams } = setupRaw(async () => ok("t-9"));

      // When
      const result = await run(teams);

      // Then
      expect(result).toEqual({ status: "ok", data: "t-9" });
    });

    it("加入は、ハイフンを除き、小文字を大文字に、OをIとLを1にして渡す", async () => {
      // Given
      const { teams, database } = setupRaw(async () => ok("t-9"));

      // When
      await teams.joinTeam("ABCD-efgh-0OIL");

      // Then
      expect(database.rpc).toHaveBeenCalledExactlyOnceWith("join_team", {
        p_invite_code: "ABCDEFGH0011",
      });
    });
  });

  describe("メンバーの照会", () => {
    it("確かめた利用者を自分にして、所属するチームごとのメンバーを、チーム名の昇順・自分が先頭の並びで返す", async () => {
      // Given
      const { teams } = setupRaw(
        async () =>
          ok([
            {
              id: "t-2",
              name: "夜練",
              team_members: [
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
        { status: "authenticated", userId: "u-1" },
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
              ],
            },
          ],
        },
      });
    });

    it("通信の途中で届かず、通信できなくなっていれば、offlineにする", async () => {
      // Given
      const rig = createTeamsRig({ teams: [] });
      rig.reads.people.mockImplementation(async () => {
        rig.connectivity.goOffline();
        return { data: null, error: { message: "fetch failed" }, status: 0 };
      });

      // When
      const result = await rig.teams.fetchPeople();

      // Then
      expect(result).toEqual({ status: "offline" });
    });
  });

  describe("通信の復帰の合図", () => {
    it("オフラインなら、次に通信が戻ったときに1回だけ合図を呼ぶ", () => {
      // Given
      const rig = createTeamsRig({ offline: true });
      const listener = vi.fn();
      rig.teams.whenOnline(listener);

      // When
      rig.connectivity.goOnline();
      rig.connectivity.goOffline();
      rig.connectivity.goOnline();

      // Then
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("操作の後の移動", () => {
    it("チームへ進むと、そのチームの画面の履歴を積む", () => {
      // Given
      const rig = createTeamsRig();

      // When
      rig.teams.enterTeam(TEAM_ID);

      // Then
      expect(rig.navigation.go).toHaveBeenCalledExactlyOnceWith(
        `/teams/${TEAM_ID}`,
      );
    });

    it("一覧へ移ると、今の履歴を一覧に置き換える", () => {
      // Given
      const rig = createTeamsRig();

      // When
      rig.teams.leaveToList();

      // Then
      expect(rig.navigation.replace).toHaveBeenCalledExactlyOnceWith("/teams");
    });
  });

  describe("時間の上限", () => {
    it("応答が上限まで届かなければ、結果が分からないため成功にせず、errorにする", async () => {
      // Given
      const rig = createTeamsRig({ teams: [] });
      rig.writes.create_team.mockReturnValue(new Promise(() => {}));
      const pending = rig.teams.createTeam("夜練");

      // When
      await rig.clock.advanceAsync(10_000);

      // Then
      expect(await pending).toEqual({ status: "error" });
    });
  });
});
