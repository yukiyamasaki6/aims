import { describe, expect, it } from "vitest";
import {
  canRemoveMember,
  formatInviteCode,
  isSoleAdmin,
  isTeamAdmin,
  normalizeInviteCode,
  type ServerTeam,
  sortedTeams,
  type Team,
  teamOf,
} from "./team";

describe("sortedTeams", () => {
  it("チームを名前の昇順に並べる", () => {
    // Given
    const teams = [
      { id: "t-2", name: "ゆうれん" },
      { id: "t-1", name: "あされん" },
    ];

    // When
    const sorted = sortedTeams(teams);

    // Then
    expect(sorted).toEqual([
      { id: "t-1", name: "あされん" },
      { id: "t-2", name: "ゆうれん" },
    ]);
  });

  it("渡した配列の順を変えない", () => {
    // Given
    const teams = [
      { id: "t-2", name: "ゆうれん" },
      { id: "t-1", name: "あされん" },
    ];

    // When
    sortedTeams(teams);

    // Then
    expect(teams.map((team) => team.id)).toEqual(["t-2", "t-1"]);
  });

  it("所属するチームが無ければ、空の配列を返す", () => {
    // Given

    // When
    const sorted = sortedTeams([]);

    // Then
    expect(sorted).toEqual([]);
  });
});

describe("teamOf", () => {
  const member = (id: string, name: string, role: string) => ({
    user_id: id,
    role,
    users: { name },
  });
  const row: ServerTeam = {
    id: "t-1",
    name: "朝練",
    team_invites: { code: "0123456789AB" },
    team_members: [
      member("u-2", "わたなべ", "admin"),
      member("u-1", "あおき", "member"),
    ],
  };

  it("メンバーを名前の順に並べ、管理者の行を権限adminとして写し、招待コードの行があればコードを持つ", () => {
    // Given

    // When
    const team = teamOf(row);

    // Then
    expect(team).toEqual({
      id: "t-1",
      name: "朝練",
      inviteCode: "0123456789AB",
      members: [
        { userId: "u-1", name: "あおき", role: "member" },
        { userId: "u-2", name: "わたなべ", role: "admin" },
      ],
    });
  });

  it("招待コードの行がnullなら、招待コードはnullになる", () => {
    // Given

    // When
    const team = teamOf({ ...row, team_invites: null });

    // Then
    expect(team.inviteCode).toBeNull();
  });
});

describe("チームの権限の判定", () => {
  const team: Team = {
    id: "t-1",
    name: "朝練",
    inviteCode: null,
    members: [
      { userId: "admin-1", name: "あおき", role: "admin" },
      { userId: "admin-2", name: "いとう", role: "admin" },
      { userId: "member-1", name: "うえだ", role: "member" },
      { userId: "member-2", name: "えんどう", role: "member" },
    ],
  };

  describe("isTeamAdmin", () => {
    it.each([
      ["管理者の行の利用者", "admin-1", true],
      ["メンバーの行の利用者", "member-1", false],
      ["所属していない利用者", "outsider", false],
    ])("%sは、%s", (_name, userId, expected) => {
      // Given

      // When
      const result = isTeamAdmin(team, userId);

      // Then
      expect(result).toBe(expected);
    });
  });

  describe("canRemoveMember", () => {
    it.each([
      ["管理者が、メンバーの行を見る", "admin-1", "member-1", true],
      ["管理者が、ほかの管理者の行を見る", "admin-1", "admin-2", true],
      ["管理者が、自分の行を見る", "admin-1", "admin-1", false],
      ["メンバーが、管理者の行を見る", "member-1", "admin-1", false],
      ["メンバーが、ほかのメンバーの行を見る", "member-1", "member-2", false],
      ["メンバーが、自分の行を見る", "member-1", "member-1", false],
    ])("%sと、除外できるかは%s", (_name, selfId, memberId, expected) => {
      // Given

      // When
      const result = canRemoveMember(team, selfId, memberId);

      // Then
      expect(result).toBe(expected);
    });
  });
});

describe("isSoleAdmin", () => {
  const withMembers = (...roles: ("admin" | "member")[]): Team => ({
    id: "t-1",
    name: "朝練",
    inviteCode: null,
    members: roles.map((role, i) => ({
      userId: `u-${i + 1}`,
      name: `名前${i + 1}`,
      role,
    })),
  });

  it.each([
    ["自分が唯一の管理者", withMembers("admin", "member"), "u-1", true],
    ["管理者が2人", withMembers("admin", "admin"), "u-1", false],
    ["自分がメンバー", withMembers("admin", "member"), "u-2", false],
  ])("%sのとき、結果は%s", (_name, team, selfId, expected) => {
    // Given

    // When
    const result = isSoleAdmin(team, selfId);

    // Then
    expect(result).toBe(expected);
  });
});

describe("formatInviteCode", () => {
  it("12文字を4文字ごとにハイフンで区切る", () => {
    // Given
    const code = "0123456789AB";

    // When
    const formatted = formatInviteCode(code);

    // Then
    expect(formatted).toBe("0123-4567-89AB");
  });
});

describe("normalizeInviteCode", () => {
  it.each([
    ["ハイフン、小文字、O・I・L", "ABCD-efgh-0OIL", "ABCDEFGH0011"],
    ["正規化の要らない入力", "0123456789AB", "0123456789AB"],
    ["Uと空白は変えない", "ab U cd", "AB U CD"],
    ["ハイフンだけ", "-", ""],
  ])("%sは、%sから%sにする", (_name, input, expected) => {
    // Given

    // When
    const normalized = normalizeInviteCode(input);

    // Then
    expect(normalized).toBe(expected);
  });
});
