// チームの値と判断。チームの表の形から画面の値への写し、権限の判定、招待コードの表示と正規化。
import type { Tables } from "@/database-types";
import { TEAMS_PATH } from "@/routes";

export type TeamRole = "admin" | "member";

export type TeamSummary = Pick<Tables<"teams">, "id" | "name">;

type TeamMember = { userId: string; name: string; role: TeamRole };

// 1つのチーム。招待コードは、無いとき、読む人が管理者でないときはnull。
export type Team = TeamSummary & {
  inviteCode: string | null;
  members: TeamMember[];
};

// チームの画面のデータ。`selfId`は自分の利用者のID。
export type TeamView = { selfId: string; team: Team };

// 書き込みの結果。拒否は、原因を利用者に伝える2つだけを持つ。sole-adminは、管理者が自分1人のための拒否。no-matchは、加入の招待コードに一致するチームが無い拒否。
export type TeamWrite<T = null> =
  | { status: "ok"; data: T }
  | { status: "sole-admin" }
  | { status: "no-match" };

// 操作の結果。届かなかったときはoffline、ほかの失敗(結果が分からないときを含む)はerror。
export type TeamResult<T = null> =
  | TeamWrite<T>
  | { status: "offline" }
  | { status: "error" };

export type TeamFailure = Exclude<TeamResult["status"], "ok">;

// 画面の操作。失敗の文言は操作ごとに持つ。
export type TeamOperation =
  | "createTeam"
  | "joinTeam"
  | "leaveTeam"
  | "rename"
  | "changeMemberRole"
  | "removeMember"
  | "deleteTeam"
  | "issueInviteCode"
  | "deleteInviteCode";

// チームの問い合わせが返す行。列は生成型から導く。所属するのは名前を決めた利用者だけのため、名前はnullでない。
export type ServerTeam = TeamSummary & {
  team_invites: Pick<Tables<"team_invites">, "code"> | null;
  team_members: (Pick<Tables<"team_members">, "user_id" | "role"> & {
    users: { name: NonNullable<Tables<"users">["name"]> };
  })[];
};

// 名前の昇順(日本語の照合順)。
export function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, "ja");
}

// 一覧の画面のデータ。チームは名前の昇順に並べる。
export function sortedTeams(teams: readonly TeamSummary[]): TeamSummary[] {
  return [...teams].sort(byName);
}

// チームの画面のデータ。メンバーは名前の昇順に並べる。
export function teamOf(row: ServerTeam): Team {
  return {
    id: row.id,
    name: row.name,
    inviteCode: row.team_invites?.code ?? null,
    members: row.team_members
      .map((member) => ({
        userId: member.user_id,
        name: member.users.name,
        // 役割の値は、DBの制約で2つのどちらかである。
        role: member.role as TeamRole,
      }))
      .sort(byName),
  };
}

export function isTeamAdmin(team: Team, userId: string): boolean {
  return team.members.some(
    (member) => member.userId === userId && member.role === "admin",
  );
}

// 管理者が自分1人か。自分が管理者で、管理者がほかにいない。
export function isSoleAdmin(team: Team, selfId: string): boolean {
  return (
    isTeamAdmin(team, selfId) &&
    team.members.filter((member) => member.role === "admin").length === 1
  );
}

// 名前の入力が空か。空白だけの入力も空とし、送らない。
export function isBlank(input: string): boolean {
  return input.trim() === "";
}

// 表示とコピーに使う招待コード。4文字ごとに「-」で区切る。
export function formatInviteCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

// 加入の入力の正規化。「-」を除き、Crockford Base32の規則(小文字は大文字、`O`は`0`、`I`と`L`は`1`)にする。ほかの文字は変えない。
export function normalizeInviteCode(input: string): string {
  return input
    .replaceAll("-", "")
    .toUpperCase()
    .replaceAll("O", "0")
    .replaceAll(/[IL]/g, "1");
}

// チームの画面の経路(`/teams/<ID>`)からチームのIDを読む。形は確かめない(IDでない値は、問い合わせが失敗する)。
export function teamIdOfPath(pathname: string): string {
  return pathname.slice(TEAMS_PATH.length + 1);
}
