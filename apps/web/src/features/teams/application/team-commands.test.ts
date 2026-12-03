import { describe, expect, it } from "vitest";
import {
  createFakeSessionReader,
  type FakeSessionReading,
} from "@/features/auth/application/session-reader-test-helpers";
import { createFakeUniqueIds } from "@/features/rounds/application/fake-unique-ids-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createTeamCommands, type TeamCommands } from "./team-commands";
import { createFakeTeamGateway } from "./team-gateway-test-helpers";

const TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

function setup(
  options: {
    offline?: boolean;
    readings?: FakeSessionReading[];
    userName?: string | null;
  } = {},
) {
  const clock = createManualClock(1000);
  const connectivity = createFakeConnectivity(options.offline);
  const { sessionReader, readSession } = createFakeSessionReader(
    options.readings,
  );
  const fake = createFakeTeamGateway({
    userName: options.userName,
    teams: [
      {
        id: TEAM_ID,
        name: "朝練",
        inviteCode: "0123456789AB",
        members: [{ userId: "user-1", name: "佐藤", role: "admin" }],
      },
    ],
  });
  const commands = createTeamCommands({
    gateway: fake.gateway,
    sessionReader,
    connectivity,
    clock,
    ids: createFakeUniqueIds({ prefix: "team" }).ids,
  });
  return { commands, clock, connectivity, readSession, ...fake };
}

type Run = (commands: TeamCommands) => Promise<{ status: string }>;

const loads: [string, Run][] = [
  ["ユーザー名の読み込み", (c) => c.loadUserName()],
  ["一覧の読み込み", (c) => c.loadTeams()],
  ["チームの読み込み", (c) => c.loadTeam(TEAM_ID)],
];

const operations: [string, Run][] = [
  ["ユーザー名の変更", (c) => c.changeUserName("鈴木")],
  ["チームの作成", (c) => c.createTeam({ teamId: "team-new", name: "夜練" })],
  ["加入", (c) => c.joinTeam("0123456789AB")],
  ["チーム名の変更", (c) => c.renameTeam(TEAM_ID, "夜練")],
  ["チームの削除", (c) => c.deleteTeam(TEAM_ID)],
  ["招待コードの発行", (c) => c.issueInviteCode(TEAM_ID)],
  ["招待コードの削除", (c) => c.deleteInviteCode(TEAM_ID)],
  ["脱退", (c) => c.leaveTeam(TEAM_ID)],
  ["メンバーを外す", (c) => c.removeMember(TEAM_ID, "user-2")],
  ["権限の変更", (c) => c.setMemberRole(TEAM_ID, "user-2", "admin")],
];

const everything = [...loads, ...operations];

describe("通信とサインインの確認の順", () => {
  describe.each(everything)("%s", (_name, run) => {
    it("通信でき、認証済みなら、実行して成功を返す", async () => {
      // Given
      const rig = setup();

      // When
      const result = await run(rig.commands);

      // Then
      expect(result.status).toBe("ok");
      expect(rig.reads() + rig.writes()).toBeGreaterThan(0);
    });

    it.each<[string, FakeSessionReading]>([
      ["確認できない", { status: "unknown" }],
      ["未認証", { status: "unauthenticated" }],
    ])(
      "開始の時点で通信できなければ、サインインの状態が%sでもofflineにし、問い合わせない",
      async (_reading, reading) => {
        // Given
        const rig = setup({ offline: true, readings: [reading] });

        // When
        const result = await run(rig.commands);

        // Then
        expect(result).toEqual({ status: "offline" });
        expect(rig.reads() + rig.writes()).toBe(0);
      },
    );

    it("サインインを確認できず、確認の間に通信できなくなれば、offlineにし、問い合わせない", async () => {
      // Given
      const rig = setup({
        readings: [
          async () => {
            rig.connectivity.goOffline();
            return { status: "unknown" };
          },
        ],
      });

      // When
      const result = await run(rig.commands);

      // Then
      expect(result).toEqual({ status: "offline" });
      expect(rig.reads() + rig.writes()).toBe(0);
    });

    it.each<[string, boolean, "unknown" | "unauthenticated"]>([
      ["通信できるのに確認できない", false, "unknown"],
      ["未認証", false, "unauthenticated"],
      ["未認証で、確認の間に通信できなくなる", true, "unauthenticated"],
    ])(
      "サインインが%sなら、失敗にし、問い合わせない",
      async (_reading, disconnects, status) => {
        // Given
        const rig = setup({
          readings: [
            async () => {
              if (disconnects) rig.connectivity.goOffline();
              return { status };
            },
          ],
        });

        // When
        const result = await run(rig.commands);

        // Then
        expect(result).toEqual({ status: "failed" });
        expect(rig.reads() + rig.writes()).toBe(0);
      },
    );
  });
});

describe("今の利用者での実行", () => {
  const signedIn: FakeSessionReading[] = [
    { status: "authenticated", userId: "user-session" },
  ];

  it("ユーザー名の読み込みは、確かめた利用者の名前を読む", async () => {
    // Given
    const rig = setup({ readings: signedIn });

    // When
    const result = await rig.commands.loadUserName();

    // Then
    expect(rig.gateway.userName).toHaveBeenCalledExactlyOnceWith(
      "user-session",
    );
    expect(result).toEqual({ status: "ok", data: "佐藤" });
  });

  it("名前を決めていない利用者のユーザー名の読み込みは、nullの成功にする", async () => {
    // Given
    const rig = setup({ userName: null, readings: signedIn });

    // When
    const result = await rig.commands.loadUserName();

    // Then
    expect(result).toEqual({ status: "ok", data: null });
  });

  it("一覧の読み込みは、チームだけを問い合わせ、名前の昇順の配列で返す", async () => {
    // Given
    const rig = setup({ readings: signedIn });
    rig.gateway.teams.mockResolvedValue({
      status: "ok",
      data: [
        { id: "t-2", name: "ゆうれん" },
        { id: "t-1", name: "あされん" },
      ],
    });

    // When
    const result = await rig.commands.loadTeams();

    // Then
    expect(result).toEqual({
      status: "ok",
      data: [
        { id: "t-1", name: "あされん" },
        { id: "t-2", name: "ゆうれん" },
      ],
    });
    expect(rig.gateway.userName).not.toHaveBeenCalled();
  });

  it("チームの読み込みは、確かめた利用者を自分にする", async () => {
    // Given
    const rig = setup({
      readings: [{ status: "authenticated", userId: "user-1" }],
    });

    // When
    const result = await rig.commands.loadTeam(TEAM_ID);

    // Then
    expect(result).toMatchObject({
      status: "ok",
      data: { selfId: "user-1", team: { id: TEAM_ID, name: "朝練" } },
    });
  });

  it("読めないチームは、nullの成功にする", async () => {
    // Given
    const rig = setup({ readings: signedIn });
    rig.gateway.team.mockResolvedValue({ status: "ok", data: null });

    // When
    const result = await rig.commands.loadTeam(TEAM_ID);

    // Then
    expect(result).toEqual({ status: "ok", data: null });
  });

  it("ユーザー名の変更は、確かめた利用者の名前を更新する", async () => {
    // Given
    const rig = setup({ readings: signedIn });

    // When
    await rig.commands.changeUserName("鈴木");

    // Then
    expect(rig.gateway.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-session",
      "鈴木",
    );
  });

  it("脱退は、確かめた利用者をチームから外す", async () => {
    // Given
    const rig = setup({ readings: signedIn });

    // When
    await rig.commands.leaveTeam(TEAM_ID);

    // Then
    expect(rig.gateway.removeMember).toHaveBeenCalledExactlyOnceWith(
      TEAM_ID,
      "user-session",
    );
  });
});

describe("作成と加入", () => {
  it("作成は、払い出したIDと名前でチームを作り、名前の更新を呼ばない", async () => {
    // Given
    const rig = setup();

    // When
    const result = await rig.commands.createTeam({
      teamId: "team-new",
      name: "夜練",
    });

    // Then
    expect(result).toEqual({ status: "ok", data: "team-new" });
    expect(rig.gateway.createTeam).toHaveBeenCalledExactlyOnceWith(
      "team-new",
      "夜練",
    );
    expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
  });

  it("加入は、前後の空白を変えずに渡し、名前の更新を呼ばない", async () => {
    // Given
    const rig = setup();

    // When
    await rig.commands.joinTeam(" 0123456789AB ");

    // Then
    expect(rig.gateway.joinTeam).toHaveBeenCalledExactlyOnceWith(
      " 0123456789AB ",
    );
    expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
  });

  it("加入は、ハイフンを除き、小文字を大文字に、OをIとLを1にして渡す", async () => {
    // Given
    const rig = setup();

    // When
    await rig.commands.joinTeam("ABCD-efgh-0OIL");

    // Then
    expect(rig.gateway.joinTeam).toHaveBeenCalledExactlyOnceWith(
      "ABCDEFGH0011",
    );
  });
});

describe("加入の結果", () => {
  it.each([
    ["failed", { status: "failed" }],
    ["no-match", { status: "no-match" }],
  ] as const)("ゲートウェイの%sを、そのまま返す", async (_name, result) => {
    // Given
    const rig = setup();
    rig.gateway.joinTeam.mockResolvedValue(result);

    // When
    const joined = await rig.commands.joinTeam("0123456789AB");

    // Then
    expect(joined).toEqual(result);
  });
});

describe("メンバーの除外", () => {
  it("メンバーの除外は、指定した利用者をチームから外す", async () => {
    // Given
    const rig = setup();

    // When
    await rig.commands.removeMember(TEAM_ID, "user-2");

    // Then
    expect(rig.gateway.removeMember).toHaveBeenCalledExactlyOnceWith(
      TEAM_ID,
      "user-2",
    );
  });
});

describe("時間の上限", () => {
  // どの問い合わせと書き込みも終わらない組み立て。
  function never() {
    const rig = setup();
    for (const method of Object.values(rig.gateway)) {
      method.mockReturnValue(new Promise<never>(() => {}));
    }
    return rig;
  }

  it.each(everything)(
    "%sは、9,999msでは結果を返さず、10,000msで失敗にする",
    async (_name, run) => {
      // Given
      const rig = never();
      const results: unknown[] = [];
      void run(rig.commands).then((result) => results.push(result));

      // When
      await rig.clock.advanceAsync(9_999);
      const before = [...results];
      await rig.clock.advanceAsync(1);

      // Then
      expect(before).toEqual([]);
      expect(results).toEqual([{ status: "failed" }]);
    },
  );

  it.each(everything)(
    "%sは、サインインの確認が打ち切りの後に認証済みで返っても、問い合わせない",
    async (_name, run) => {
      // Given
      const session = Promise.withResolvers<{
        status: "authenticated";
        userId: string;
      }>();
      const rig = setup({ readings: [() => session.promise] });
      const running = run(rig.commands);
      await rig.clock.advanceAsync(10_000);

      // When
      session.resolve({ status: "authenticated", userId: "user-1" });
      await rig.clock.advanceAsync(1);

      // Then
      expect(await running).toEqual({ status: "failed" });
      expect(rig.reads() + rig.writes()).toBe(0);
    },
  );

  it("上限の前に終われば、時間の上限の登録を残さない", async () => {
    // Given
    const rig = setup();

    // When
    await rig.commands.loadTeams();

    // Then
    expect(rig.clock.pendingCount()).toBe(0);
  });
});

describe("作成するチームのID", () => {
  it("呼ぶたびに新しいIDを払い出す", () => {
    // Given
    const rig = setup();

    // When
    const ids = [rig.commands.newTeamId(), rig.commands.newTeamId()];

    // Then
    expect(ids).toEqual(["team-1", "team-2"]);
  });
});
