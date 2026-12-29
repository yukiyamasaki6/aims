import { describe, expect, it, vi } from "vitest";
import { type ContentFetcher, createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { FAKE_ORIGIN } from "@/invitation/browser-invitation-test-helpers";
import { roundPath, teamInvitePath, teamPath } from "@/routes";
import type { DbResponse } from "@/server";
import {
  createFakeConnectivity,
  createFakeVisibility,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import { createTeams, type Teams } from "./teams";
import {
  createTeamsRig,
  FAILED,
  NO_MATCH_REFUSAL,
  ok,
  SOLE_ADMIN_REFUSAL,
  TEAM_ID,
  teamWith,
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
// wrapContent: 通信の口を包む。
function setupRaw(
  respond: () => Promise<DbResponse> = async () => ok(),
  wrapContent: (content: ContentFetcher) => ContentFetcher = (content) =>
    content,
) {
  const connectivity = createFakeConnectivity();
  const visibility = createFakeVisibility();
  const database = {
    select: vi.fn(respond),
    selectRpc: vi.fn(respond),
    update: vi.fn(respond),
    delete: vi.fn(respond),
    rpc: vi.fn(respond),
  };
  const onChanged = vi.fn();
  const teams = createTeams({
    database: database as unknown as Parameters<
      typeof createTeams
    >[0]["database"],
    content: wrapContent(
      createContentFetcher({
        sessionReader: createFakeSignedInReader([
          { status: "authenticated", userId: "u-1" },
        ]).sessionReader,
        connectivity,
        clock: createManualClock(),
      }),
    ),
    connectivity,
    visibility,
    storage: createStorage(),
    onChanged,
  });
  return { teams, database, connectivity, visibility, onChanged };
}

// 一覧の読み直しは操作の結果と別に進むので、非同期の処理を進めてから確かめる。
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const LIST_QUERY = {
  table: "teams",
  columns: "id, name, team_members(user_id, users(name))",
};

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
    async (g) => {
      g.list.refresh();
      await flush();
      return { status: g.list.read() === null ? "unread" : "ok" };
    },
    { method: "select", args: [LIST_QUERY] },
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
    "招待の照会",
    (g) => g.lookupInvite("0123456789AB"),
    rpc("lookup_team_invite", { p_invite_code: "0123456789AB" }),
    [{ name: "朝練", admin_names: ["佐藤"], member_count: 3 }],
  ],
  [
    "招待コードの削除",
    (g) => g.deleteInviteCode("t-1"),
    rpc("delete_team_invite_code", { p_team_id: "t-1" }),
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
  });

  describe("一覧が変わる操作", () => {
    it.each<[string, Run, Sent, unknown]>([
      [
        "作成",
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
        "改名",
        (g) => g.renameTeam("t-1", "夜練"),
        rpc("rename_team", { p_team_id: "t-1", p_name: "夜練" }),
        null,
      ],
      [
        "脱退",
        (g) => g.leaveTeam("t-1"),
        rpc("remove_team_member", { p_team_id: "t-1", p_user_id: "u-1" }),
        null,
      ],
      [
        "除外",
        (g) => g.removeMember("t-1", "u-2"),
        rpc("remove_team_member", { p_team_id: "t-1", p_user_id: "u-2" }),
        null,
      ],
      [
        "削除",
        (g) => g.deleteTeam("t-1"),
        rpc("delete_team", { p_team_id: "t-1" }),
        null,
      ],
    ])(
      "%sは、対象の手続きを1回呼び、ほかの呼び出しは一覧の読み込みだけにして、変更を1回知らせる",
      async (_name, run, sent, data) => {
        // Given
        const { teams, database, onChanged } = setupRaw(async () => ok(data));

        // When
        const result = await run(teams);
        await flush();

        // Then
        expect(result.status).toBe("ok");
        expect(database.rpc).toHaveBeenCalledExactlyOnceWith(...sent.args);
        expect(database.select).toHaveBeenCalledExactlyOnceWith(LIST_QUERY);
        expect(database.selectRpc).not.toHaveBeenCalled();
        expect(database.update).not.toHaveBeenCalled();
        expect(database.delete).not.toHaveBeenCalled();
        expect(onChanged).toHaveBeenCalledOnce();
      },
    );

    it("変更は、操作の応答が届いてから知らせる", async () => {
      // Given
      const reply = Promise.withResolvers<DbResponse>();
      const { teams, onChanged } = setupRaw(() => reply.promise);

      // When
      const removing = teams.removeMember("t-1", "u-2");
      await flush();
      expect(onChanged).not.toHaveBeenCalled();
      reply.resolve(ok());
      await removing;

      // Then
      expect(onChanged).toHaveBeenCalledOnce();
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

    it("加入の、名前を決めていない拒否は、errorにする", async () => {
      // Given
      const { teams } = setupRaw(async () =>
        refused("PT409", 409, "team_joiner_unnamed"),
      );

      // When
      const result = await teams.joinTeam("CODE");

      // Then
      expect(result).toEqual({ status: "error" });
    });
  });

  describe("成功の応答の内容", () => {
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
  });

  describe("所属するチームの一覧", () => {
    const rows = [
      {
        id: "t-2",
        name: "ゆうれん",
        team_members: [
          { user_id: "u-3", users: { name: "かとう" } },
          { user_id: "u-2", users: { name: "あおき" } },
          { user_id: "u-1", users: { name: "わたなべ" } },
        ],
      },
      {
        id: "t-1",
        name: "あされん",
        team_members: [{ user_id: "u-1", users: { name: "わたなべ" } }],
      },
    ];
    const sorted = [
      {
        id: "t-1",
        name: "あされん",
        members: [{ id: "u-1", name: "わたなべ" }],
      },
      {
        id: "t-2",
        name: "ゆうれん",
        members: [
          { id: "u-1", name: "わたなべ" },
          { id: "u-2", name: "あおき" },
          { id: "u-3", name: "かとう" },
        ],
      },
    ];

    // 一覧を読み直し、結果が状態に出るまで進める。
    const refresh = async (teams: Teams) => {
      teams.list.refresh();
      await flush();
    };

    describe("読み込み", () => {
      it("読む前は、一覧が無い", () => {
        // Given
        const { teams } = setupRaw();

        // When
        const before = teams.list.read();

        // Then
        expect(before).toBeNull();
      });

      it.each([
        [
          "2件は、チーム名の昇順にし、メンバーは自分を先頭に名前の昇順にする",
          rows,
          sorted,
        ],
        ["0件は、空の配列にする", [], []],
      ])("読み直しに成功して%s", async (_name, data, expected) => {
        // Given
        const { teams } = setupRaw(async () => ok(data));

        // When
        await refresh(teams);

        // Then
        expect(teams.list.read()).toEqual(expected);
      });

      it("状態が変わると購読者に知らせ、解除した後は知らせない", async () => {
        // Given
        const { teams } = setupRaw(async () => ok(rows));
        const listener = vi.fn();
        const unsubscribe = teams.list.subscribe(listener);
        await refresh(teams);
        const notified = listener.mock.calls.length;

        // When
        unsubscribe();
        await refresh(teams);

        // Then
        expect(notified).toBeGreaterThan(0);
        expect(listener).toHaveBeenCalledTimes(notified);
      });

      it("読み直している間は、前の状態のままにする", async () => {
        // Given
        const { teams, database } = setupRaw(async () => ok(rows));
        await refresh(teams);
        const before = teams.list.read();
        database.select.mockReturnValue(new Promise<never>(() => {}));

        // When
        await refresh(teams);

        // Then
        expect(teams.list.read()).toBe(before);
      });

      it.each<[string, () => Promise<DbResponse>]>([
        ["失敗の応答になる", async () => FAILED],
        [
          "例外になる",
          async () => {
            throw new Error("failed");
          },
        ],
      ])(
        "読み直しが%sと、読めた一覧を保ち、一度も読めていなければ一覧は無いままである",
        async (_name, fail) => {
          // Given
          const loaded = setupRaw(async () => ok(rows));
          await refresh(loaded.teams);
          loaded.database.select.mockImplementation(fail);
          const unread = setupRaw(fail);

          // When
          await refresh(loaded.teams);
          await refresh(unread.teams);

          // Then
          expect(loaded.teams.list.read()).toEqual(sorted);
          expect(unread.teams.list.read()).toBeNull();
        },
      );

      it("読み直しが重なり、先に始めた結果が後に始めた結果より後に届いても、後に始めた結果のままにする", async () => {
        // Given
        const earlier = Promise.withResolvers<DbResponse>();
        const later = Promise.withResolvers<DbResponse>();
        const { teams, database } = setupRaw();
        database.select
          .mockReturnValueOnce(earlier.promise)
          .mockReturnValueOnce(later.promise);
        await refresh(teams);
        await refresh(teams);

        // When
        later.resolve(ok(rows));
        await flush();
        earlier.resolve(ok([]));
        await flush();

        // Then
        expect(teams.list.read()).toEqual(sorted);
      });
    });

    describe("読む時点", () => {
      it("始めると1回読む", async () => {
        // Given
        const { teams, database } = setupRaw(async () => ok(rows));

        // When
        teams.start();
        await flush();

        // Then
        expect(database.select).toHaveBeenCalledExactlyOnceWith(LIST_QUERY);
        expect(teams.list.read()).toEqual(sorted);
      });

      it.each<[string, (raw: ReturnType<typeof setupRaw>) => void]>([
        [
          "通信が復帰する",
          ({ connectivity }) => {
            connectivity.goOffline();
            connectivity.goOnline();
          },
        ],
        [
          "画面が見える状態になる",
          ({ visibility }) => visibility.becomeVisible(),
        ],
      ])("始めた後に%sと、1回読み直す", async (_name, happen) => {
        // Given
        const raw = setupRaw(async () => ok([]));
        raw.teams.start();
        await flush();
        raw.database.select.mockClear();
        raw.database.select.mockResolvedValue(ok(rows));

        // When
        happen(raw);
        await flush();

        // Then
        expect(raw.database.select).toHaveBeenCalledTimes(1);
        expect(raw.teams.list.read()).toEqual(sorted);
      });
    });

    describe("操作の反映", () => {
      const Code = "0123456789AB";
      const joinable = teamWith("admin", {
        inviteCode: Code,
        members: [{ userId: "user-2", name: "鈴木", role: "admin" }],
      });
      const self = { id: "user-1", name: "佐藤" };
      const other = { id: "user-2", name: "鈴木" };
      const both = { id: TEAM_ID, name: "朝練", members: [self, other] };

      it.each<[string, Parameters<typeof createTeamsRig>[0], Run, unknown]>([
        [
          "作成",
          {},
          (g) => g.createTeam("夜練"),
          [{ id: "new-team-1", name: "夜練", members: [self] }],
        ],
        ["加入", { teams: [joinable] }, (g) => g.joinTeam(Code), [both]],
        [
          "改名",
          { teams: [teamWith("admin")] },
          (g) => g.renameTeam(TEAM_ID, "夜練"),
          [{ ...both, name: "夜練" }],
        ],
        [
          "除外",
          { teams: [teamWith("admin")] },
          (g) => g.removeMember(TEAM_ID, "user-2"),
          [{ ...both, members: [self] }],
        ],
        [
          "脱退",
          { teams: [teamWith("member")] },
          (g) => g.leaveTeam(TEAM_ID),
          [],
        ],
        [
          "削除",
          { teams: [teamWith("admin")] },
          (g) => g.deleteTeam(TEAM_ID),
          [],
        ],
      ])(
        "%sに成功すると、一覧に反映する",
        async (_name, options, run, expected) => {
          // Given
          const rig = createTeamsRig(options);
          await refresh(rig.teams);

          // When
          await run(rig.teams);
          await flush();

          // Then
          expect(rig.teams.list.read()).toEqual(expected);
        },
      );

      type Rig = ReturnType<typeof createTeamsRig>;

      it.each<[string, (rig: Rig) => void, Run]>([
        [
          "作成がerror",
          (rig) => rig.writes.create_team.mockResolvedValue(FAILED),
          (g) => g.createTeam("夜練"),
        ],
        [
          "加入がerror",
          (rig) => rig.writes.join_team.mockResolvedValue(FAILED),
          (g) => g.joinTeam(Code),
        ],
        [
          "改名がerror",
          (rig) => rig.writes.rename_team.mockResolvedValue(FAILED),
          (g) => g.renameTeam(TEAM_ID, "夜練"),
        ],
        [
          "脱退がerror",
          (rig) => rig.writes.remove_team_member.mockResolvedValue(FAILED),
          (g) => g.leaveTeam(TEAM_ID),
        ],
        [
          "削除がerror",
          (rig) => rig.writes.delete_team.mockResolvedValue(FAILED),
          (g) => g.deleteTeam(TEAM_ID),
        ],
        [
          "脱退がsole-admin",
          (rig) =>
            rig.writes.remove_team_member.mockResolvedValue(SOLE_ADMIN_REFUSAL),
          (g) => g.leaveTeam(TEAM_ID),
        ],
        ["加入が一致なし", () => {}, (g) => g.joinTeam("UNKNOWN")],
      ])(
        "%sでも、一覧を読み直して、変更を知らせる",
        async (_name, arrange, run) => {
          // Given
          const rig = createTeamsRig({ teams: [teamWith("admin")] });
          arrange(rig);

          // When
          await run(rig.teams);
          await flush();

          // Then
          expect(rig.reads.teams).toHaveBeenCalledTimes(1);
          expect(rig.onChanged).toHaveBeenCalledOnce();
        },
      );

      it("操作がofflineでも、一覧の問い合わせを始める", async () => {
        // Given
        // 操作だけを通信できずに終え、続く読み直しは送れるようにするため、最初の1回だけofflineを返す。
        let sent = 0;
        const { teams, database } = setupRaw(
          async () => ok(rows),
          (content) => ({
            fetchContent: async (run) => {
              sent += 1;
              return sent === 1
                ? { status: "offline" }
                : content.fetchContent(run);
            },
          }),
        );

        // When
        const result = await teams.renameTeam("t-1", "夜練");
        await flush();

        // Then
        expect(result).toEqual({ status: "offline" });
        expect(database.select).toHaveBeenCalledExactlyOnceWith(LIST_QUERY);
      });

      it("一覧の読み込みが終わらなくても、操作の応答は返る", async () => {
        // Given
        const rig = createTeamsRig({ teams: [teamWith("admin")] });
        rig.reads.teams.mockReturnValue(new Promise<never>(() => {}));

        // When
        const result = await rig.teams.renameTeam(TEAM_ID, "夜練");

        // Then
        expect(result.status).toBe("ok");
      });

      it.each<[string, Run]>([
        ["権限の変更", (g) => g.setMemberRole(TEAM_ID, "user-2", "admin")],
        ["招待コードの発行", (g) => g.issueInviteCode(TEAM_ID, null)],
        ["招待コードの削除", (g) => g.deleteInviteCode(TEAM_ID)],
        ["招待の照会", (g) => g.lookupInvite(Code)],
      ])("%sでは、一覧を読み直さず、変更も知らせない", async (_name, run) => {
        // Given
        const rig = createTeamsRig({
          teams: [teamWith("admin", { inviteCode: Code })],
        });

        // When
        const result = await run(rig.teams);
        await flush();

        // Then
        expect(result.status).toBe("ok");
        expect(rig.reads.teams).not.toHaveBeenCalled();
        expect(rig.onChanged).not.toHaveBeenCalled();
      });
    });
  });

  describe("画面の準備", () => {
    const Code = "0123456789AB";
    const prepare = (rig: ReturnType<typeof createTeamsRig>, path: string) =>
      rig.teams.prepare(new URL(path, FAKE_ORIGIN));

    it.each([
      ["チームの詳細", teamPath(TEAM_ID), { team: { name: "朝練" } }],
      [
        "参加",
        teamInvitePath(Code),
        { matched: true, value: { name: "朝練" } },
      ],
    ])(
      "%sは、画面が示すチームの読み込みの結果で解決する",
      async (_name, path, data) => {
        // Given
        const rig = createTeamsRig({
          teams: [teamWith("admin", { inviteCode: Code })],
        });

        // When
        const result = await prepare(rig, path)?.result;

        // Then
        expect(result).toMatchObject({ status: "ok", data });
      },
    );

    it("読み込みの失敗も、拒否せずに結果にする", async () => {
      // Given
      const rig = createTeamsRig();
      rig.reads.team.mockResolvedValue(FAILED);

      // When
      const result = await prepare(rig, teamPath(TEAM_ID))?.result;

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it.each(["/teams", roundPath(TEAM_ID)])("%sは、準備しない", (path) => {
      // Given
      const rig = createTeamsRig();

      // When
      const preparation = prepare(rig, path);

      // Then
      expect(preparation).toBeNull();
      expect(rig.readCount()).toBe(0);
    });
  });
});
