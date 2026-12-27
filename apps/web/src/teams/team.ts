// チームの値と判断。チームの表の形から画面の値への写し、権限の判定。
import type { Tables } from "@/database-types";
import type { InviteCode } from "@/invitation";
import { TEAMS_PATH } from "@/routes";

export type TeamRole = "admin" | "member";

type TeamSummary = Pick<Tables<"teams">, "id" | "name">;

type TeamMember = { userId: string; name: string; role: TeamRole };

// 画面の準備の結果を受け取る鍵。
export const teamKeyOf = (teamId: string) => `team:${teamId}`;
export const teamJoinKeyOf = (code: string) => `team-join:${code}`;

// 1つのチーム。招待コードは、無いとき(期限切れを含む)、読む人が管理者でないときはnull。
export type Team = TeamSummary & {
  invite: InviteCode | null;
  members: TeamMember[];
};

// チームの画面のデータ。`selfId`は自分の利用者のID。
export type TeamView = { selfId: string; team: Team };

// メンバーへの変更。roleは新しい権限で、nullは除外。
export type MemberChange = { userId: string; role: TeamRole | null };

// 書き込みの結果。拒否は、原因を利用者に伝える、管理者が自分1人のための拒否(sole-admin)だけを持つ。
export type TeamWrite<T = null> =
  | { status: "ok"; data: T }
  | { status: "sole-admin" };

// 操作の結果。届かなかったときはoffline、ほかの失敗(結果が分からないときを含む)はerror。
export type TeamResult<T = null> =
  | TeamWrite<T>
  | { status: "offline" }
  | { status: "error" };

export type TeamFailure = Exclude<TeamResult["status"], "ok">;

// 画面の操作。失敗の文言は操作ごとに持つ。
export type TeamOperation =
  | "createTeam"
  | "leaveTeam"
  | "rename"
  | "changeMemberRole"
  | "removeMember"
  | "deleteTeam";

// チームの問い合わせが返す行。列は生成型から導く。所属するのは名前を決めた利用者だけのため、名前はnullでない。
export type ServerTeam = TeamSummary & {
  team_invites: Pick<Tables<"team_invites">, "code" | "expires_at"> | null;
  team_members: (Pick<Tables<"team_members">, "user_id" | "role"> & {
    users: { name: NonNullable<Tables<"users">["name"]> };
  })[];
};

// 名前の昇順(日本語の照合順)。
export function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, "ja");
}

// チームの画面のデータ。メンバーは名前の昇順に並べる。
export function teamOf(row: ServerTeam): Team {
  return {
    id: row.id,
    name: row.name,
    invite: row.team_invites && {
      code: row.team_invites.code,
      expiresAt: row.team_invites.expires_at,
    },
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

// メンバーへの変更を反映したチーム。いない人への変更は何もしない。
export function teamWithChange(
  team: Team,
  { userId, role }: MemberChange,
): Team {
  return {
    ...team,
    members:
      role === null
        ? team.members.filter((member) => member.userId !== userId)
        : team.members.map((member) =>
            member.userId === userId ? { ...member, role } : member,
          ),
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

// チームの画面の経路(`/teams/<ID>`)からチームのIDを読む。形は確かめない(IDでない値は、問い合わせが失敗する)。
export function teamIdOfPath(pathname: string): string {
  return pathname.slice(TEAMS_PATH.length + 1);
}
