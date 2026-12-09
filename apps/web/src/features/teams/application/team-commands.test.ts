import { describe, expect, it } from "vitest";
import {
  createFakeSessionReader,
  type FakeSessionReading,
} from "@/features/auth/application/session-reader-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import { createContentFetcher } from "@/shared/fetching/content-fetcher";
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
  const { sessionReader } = createFakeSessionReader(options.readings);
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
  const navigation = createFakePageNavigation();
  const commands = createTeamCommands({
    gateway: fake.gateway,
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    pageNavigation: navigation.pageNavigation,
  });
  return { commands, navigation, ...fake };
}

type Run = (commands: TeamCommands) => Promise<{ status: string }>;

const loads: [string, Run][] = [
  ["ユーザー名の読み込み", (c) => c.loadUserName()],
  ["一覧の読み込み", (c) => c.loadTeams()],
  ["チームの読み込み", (c) => c.loadTeam(TEAM_ID)],
];

const operations: [string, Run][] = [
  ["ユーザー名の変更", (c) => c.changeUserName("鈴木")],
  ["チームの作成", (c) => c.createTeam("夜練")],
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

// 通信の可否、サインインの確認、時間の上限は取得の手続き(content-fetcher.test.ts)で確かめる。ここでは、手続きがそれを通して送ることと、結果の並べ方を確かめる。
describe("取得の手続きを通した送信", () => {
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

    it("通信できなければofflineにし、問い合わせない", async () => {
      // Given
      const rig = setup({ offline: true });

      // When
      const result = await run(rig.commands);

      // Then
      expect(result).toEqual({ status: "offline" });
      expect(rig.reads() + rig.writes()).toBe(0);
    });

    it("問い合わせが失敗したら、errorにする", async () => {
      // Given
      const rig = setup();
      for (const method of Object.values(rig.gateway)) {
        method.mockResolvedValue({ status: "failed" });
      }

      // When
      const result = await run(rig.commands);

      // Then
      expect(result).toEqual({ status: "error" });
    });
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
    expect(result).toEqual({
      status: "ok",
      data: "佐藤",
      userId: "user-session",
    });
  });

  it("名前を決めていない利用者のユーザー名の読み込みは、nullの成功にする", async () => {
    // Given
    const rig = setup({ userName: null, readings: signedIn });

    // When
    const result = await rig.commands.loadUserName();

    // Then
    expect(result).toEqual({
      status: "ok",
      data: null,
      userId: "user-session",
    });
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
      userId: "user-session",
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
    expect(result).toEqual({
      status: "ok",
      data: null,
      userId: "user-session",
    });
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
  it("作成は、名前でチームを作って作ったチームのIDを返し、名前の更新を呼ばない", async () => {
    // Given
    const rig = setup();

    // When
    const result = await rig.commands.createTeam("夜練");

    // Then
    expect(result).toEqual({ status: "ok", data: "new-team-1" });
    expect(rig.gateway.createTeam).toHaveBeenCalledExactlyOnceWith("夜練");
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

describe("書き込みの拒否", () => {
  it("加入の招待コードの不一致を、no-matchで返す", async () => {
    // Given
    const rig = setup();
    rig.gateway.joinTeam.mockResolvedValue({
      status: "ok",
      data: { status: "no-match" },
    });

    // When
    const joined = await rig.commands.joinTeam("0123456789AB");

    // Then
    expect(joined).toEqual({ status: "no-match" });
  });

  it("管理者が自分1人のための拒否を、sole-adminで返す", async () => {
    // Given
    const rig = setup();
    rig.gateway.removeMember.mockResolvedValue({
      status: "ok",
      data: { status: "sole-admin" },
    });

    // When
    const left = await rig.commands.leaveTeam(TEAM_ID);

    // Then
    expect(left).toEqual({ status: "sole-admin" });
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

describe("操作の後の移動", () => {
  it("チームへ進むと、そのチームの画面の履歴を積む", () => {
    // Given
    const { commands, navigation } = setup();

    // When
    commands.enterTeam(TEAM_ID);

    // Then
    expect(navigation.go).toHaveBeenCalledExactlyOnceWith(`/teams/${TEAM_ID}`);
  });

  it("一覧へ移ると、今の履歴を一覧に置き換える", () => {
    // Given
    const { commands, navigation } = setup();

    // When
    commands.leaveToList();

    // Then
    expect(navigation.replace).toHaveBeenCalledExactlyOnceWith("/teams");
  });
});
