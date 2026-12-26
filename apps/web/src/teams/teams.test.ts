import { describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { DbResponse } from "@/server";
import type { Connectivity } from "@/signals";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import { createTeams, type Teams } from "./teams";
import {
  createTeamsRig,
  FAILED,
  NO_MATCH_REFUSAL,
  offlineReply,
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
function setupRaw(
  respond: () => Promise<DbResponse> = async () => ok(),
  connectivity:
    | ReturnType<typeof createFakeConnectivity>
    | Connectivity = createFakeConnectivity(),
) {
  const database = {
    select: vi.fn(respond),
    selectRpc: vi.fn(respond),
    update: vi.fn(respond),
    delete: vi.fn(respond),
    rpc: vi.fn(respond),
  };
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
    connectivity,
    storage: createStorage(),
  });
  return { teams, database };
}

// 一覧の読み直しは操作の結果と別に進むので、非同期の処理を進めてから確かめる。
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const LIST_QUERY = { table: "teams", columns: "id, name" };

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
      return { status: g.list.read().failure ?? "ok" };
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
        "削除",
        (g) => g.deleteTeam("t-1"),
        rpc("delete_team", { p_team_id: "t-1" }),
        null,
      ],
    ])(
      "%sは、対象の手続きを1回呼び、ほかの呼び出しは一覧の読み込みだけにする",
      async (_name, run, sent, data) => {
        // Given
        const { teams, database } = setupRaw(async () => ok(data));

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
      },
    );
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

  describe("所属するチームの一覧", () => {
    const rows = [
      { id: "t-2", name: "ゆうれん" },
      { id: "t-1", name: "あされん" },
    ];
    const sorted = [
      { id: "t-1", name: "あされん" },
      { id: "t-2", name: "ゆうれん" },
    ];

    // 一覧を読み直し、結果が状態に出るまで進める。
    const refresh = async (teams: Teams) => {
      teams.list.refresh();
      await flush();
    };

    describe("読み込み", () => {
      it("読む前は、一覧も失敗も無く、続けて読むと同じ参照を返す", () => {
        // Given
        const { teams } = setupRaw();

        // When
        const first = teams.list.read();
        const second = teams.list.read();

        // Then
        expect(first).toEqual({ teams: null, failure: null });
        expect(second).toBe(first);
      });

      it.each([
        ["名前が逆順の2件は、名前の昇順にする", rows, sorted],
        ["0件は、空の配列にする", [], []],
      ])("読み直しに成功して%s", async (_name, data, expected) => {
        // Given
        const { teams } = setupRaw(async () => ok(data));

        // When
        await refresh(teams);

        // Then
        expect(teams.list.read()).toEqual({ teams: expected, failure: null });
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

      it.each([
        ["error", async () => FAILED],
        ["offline", undefined],
      ] as const)(
        "読めた後の読み直しが%sになると、前の一覧と失敗の両方を持ち、次の成功で失敗が消える",
        async (failure, reply) => {
          // Given
          const connectivity = createFakeConnectivity();
          const { teams, database } = setupRaw(
            async () => ok(rows),
            connectivity,
          );
          await refresh(teams);
          database.select.mockImplementationOnce(
            reply ?? offlineReply(connectivity),
          );

          // When
          await refresh(teams);
          const failed = teams.list.read();
          connectivity.goOnline();
          await refresh(teams);

          // Then
          expect(failed).toEqual({ teams: sorted, failure });
          expect(teams.list.read()).toEqual({ teams: sorted, failure: null });
        },
      );

      it("読み込みの口が例外を投げると、errorにする", async () => {
        // Given
        const { teams } = setupRaw(async () => {
          throw new Error("failed");
        });

        // When
        await refresh(teams);

        // Then
        expect(teams.list.read()).toEqual({ teams: null, failure: "error" });
      });

      it.each([
        [
          "先の成功が後の失敗より後に届く",
          ok(rows),
          FAILED,
          { teams: null, failure: "error" },
        ],
        [
          "先の失敗が後の成功より後に届く",
          FAILED,
          ok(rows),
          { teams: sorted, failure: null },
        ],
      ])(
        "読み直しが重なり%sときは、後に始めた結果のままにする",
        async (_name, first, second, expected) => {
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
          later.resolve(second);
          await flush();
          earlier.resolve(first);
          await flush();

          // Then
          expect(teams.list.read()).toEqual(expected);
        },
      );
    });

    describe("通信の復帰", () => {
      it("オフラインの失敗を重ねた後、オンラインに戻ると、1回だけ読み直す", async () => {
        // Given
        const connectivity = createFakeConnectivity(true);
        const { teams, database } = setupRaw(
          async () => ok(rows),
          connectivity,
        );
        await refresh(teams);
        await refresh(teams);

        // When
        connectivity.goOnline();
        await flush();

        // Then
        expect(database.select).toHaveBeenCalledTimes(1);
        expect(teams.list.read()).toEqual({ teams: sorted, failure: null });
      });

      it("オフラインで失敗した後、別の契機で成功してから、オンラインの通知が来ても読み直さない", async () => {
        // Given
        // 通信が戻ってから通知が届くまでの間を作るため、共有の偽物(戻すと同時に知らせる)でなく、可否と通知を別に動かす。
        let offline = true;
        const listeners = new Set<() => void>();
        const { teams, database } = setupRaw(async () => ok(rows), {
          isOffline: () => offline,
          onOnline(listener) {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
        });
        await refresh(teams);
        offline = false;
        await refresh(teams);

        // When
        for (const listener of [...listeners]) listener();
        await flush();

        // Then
        expect(database.select).toHaveBeenCalledTimes(1);
      });

      it("errorで失敗した後は、オフラインからオンラインに切り替わっても読み直さない", async () => {
        // Given
        const connectivity = createFakeConnectivity();
        const { teams, database } = setupRaw(async () => FAILED, connectivity);
        await refresh(teams);

        // When
        connectivity.goOffline();
        connectivity.goOnline();
        await flush();

        // Then
        expect(database.select).toHaveBeenCalledTimes(1);
      });
    });

    describe("再試行", () => {
      it.each([
        ["一覧が無いときは、読み込み中に戻し", null],
        ["一覧があるときは、一覧を保ち", sorted],
      ])("%s、失敗を消して1回読み直す", async (_name, before) => {
        // Given
        const { teams, database } = setupRaw(async () => ok(rows));
        if (before) await refresh(teams);
        database.select.mockResolvedValueOnce(FAILED);
        await refresh(teams);
        const reads = database.select.mock.calls.length;

        // When
        teams.list.retry();
        const retrying = teams.list.read();
        await flush();

        // Then
        expect(retrying).toEqual({ teams: before, failure: null });
        expect(database.select).toHaveBeenCalledTimes(reads + 1);
        expect(teams.list.read()).toEqual({ teams: sorted, failure: null });
      });
    });

    describe("操作の反映", () => {
      const Code = "0123456789AB";
      const joinable = teamWith("admin", {
        inviteCode: Code,
        members: [{ userId: "user-2", name: "鈴木", role: "admin" }],
      });
      const own = [{ id: TEAM_ID, name: "朝練" }];

      it.each<[string, Parameters<typeof createTeamsRig>[0], Run, unknown]>([
        [
          "作成",
          {},
          (g) => g.createTeam("夜練"),
          [{ id: "new-team-1", name: "夜練" }],
        ],
        ["加入", { teams: [joinable] }, (g) => g.joinTeam(Code), own],
        [
          "改名",
          { teams: [teamWith("admin")] },
          (g) => g.renameTeam(TEAM_ID, "夜練"),
          [{ id: TEAM_ID, name: "夜練" }],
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
          expect(rig.teams.list.read()).toEqual({
            teams: expected,
            failure: null,
          });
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
      ])("%sでも、一覧を読み直す", async (_name, arrange, run) => {
        // Given
        const rig = createTeamsRig({ teams: [teamWith("admin")] });
        arrange(rig);

        // When
        await run(rig.teams);
        await flush();

        // Then
        expect(rig.reads.teams).toHaveBeenCalledTimes(1);
      });

      it("操作がofflineでも、一覧の読み直しを始める", async () => {
        // Given
        const rig = createTeamsRig({ teams: [teamWith("admin")] });
        rig.writes.rename_team.mockImplementation(
          offlineReply(rig.connectivity),
        );

        // When
        await rig.teams.renameTeam(TEAM_ID, "夜練");
        await flush();

        // Then
        expect(rig.teams.list.read().failure).toBe("offline");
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
        ["除外", (g) => g.removeMember(TEAM_ID, "user-2")],
        ["権限の変更", (g) => g.setMemberRole(TEAM_ID, "user-2", "admin")],
        ["招待コードの発行", (g) => g.issueInviteCode(TEAM_ID, null)],
        ["招待コードの削除", (g) => g.deleteInviteCode(TEAM_ID)],
        ["招待の照会", (g) => g.lookupInvite(Code)],
      ])("%sでは、一覧を読み直さない", async (_name, run) => {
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
      });
    });
  });
});
