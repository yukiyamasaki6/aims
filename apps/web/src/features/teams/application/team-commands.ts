import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import { TEAMS_PATH, teamPath } from "@/routes";
import type { ContentFetcher } from "@/shared/fetching/content-fetcher";
import type { QueryOutcome } from "@/shared/fetching/fetch-result";
import {
  normalizeInviteCode,
  type ServerTeam,
  sortedTeams,
  type TeamResult,
  type TeamRole,
  type TeamSummary,
  type TeamView,
  type TeamWrite,
  teamOf,
} from "../domain/team";

// チームの問い合わせと書き込みの約束。応答は結果の種類に写して返す。
export type TeamGateway = {
  // 利用者の名前。決めていなければnull。
  userName(userId: string): Promise<QueryOutcome<string | null>>;
  // 呼び出し元が所属するチーム。
  teams(): Promise<QueryOutcome<TeamSummary[]>>;
  // 1つのチーム。呼び出し元が読めなければnull。
  team(teamId: string): Promise<QueryOutcome<ServerTeam | null>>;
  updateUserName(
    userId: string,
    name: string,
  ): Promise<QueryOutcome<TeamWrite>>;
  // 作成と加入は、チームのIDを返す。
  createTeam(name: string): Promise<QueryOutcome<TeamWrite<string>>>;
  joinTeam(inviteCode: string): Promise<QueryOutcome<TeamWrite<string>>>;
  renameTeam(teamId: string, name: string): Promise<QueryOutcome<TeamWrite>>;
  deleteTeam(teamId: string): Promise<QueryOutcome<TeamWrite>>;
  issueInviteCode(teamId: string): Promise<QueryOutcome<TeamWrite>>;
  deleteInviteCode(teamId: string): Promise<QueryOutcome<TeamWrite>>;
  removeMember(
    teamId: string,
    userId: string,
  ): Promise<QueryOutcome<TeamWrite>>;
  setMemberRole(
    teamId: string,
    userId: string,
    role: TeamRole,
  ): Promise<QueryOutcome<TeamWrite>>;
};

type Session = { userId: string };

// 所属するチームを名前の昇順で返す。
async function readTeams(
  gateway: TeamGateway,
): Promise<QueryOutcome<TeamSummary[]>> {
  const result = await gateway.teams();
  if (result.status !== "ok") return result;
  return { status: "ok", data: sortedTeams(result.data) };
}

// 見つからないチームはnull。
async function readTeam(
  gateway: TeamGateway,
  selfId: string,
  teamId: string,
): Promise<QueryOutcome<TeamView | null>> {
  const result = await gateway.team(teamId);
  if (result.status !== "ok") return result;
  const row = result.data;
  return { status: "ok", data: row && { selfId, team: teamOf(row) } };
}

export type TeamCommands = ReturnType<typeof createTeamCommands>;

// チームの画面の読み込みと操作の手続きと、操作の後の移動。通信の可否、サインインの確認、時間の上限は取得の手続き(`content`)が持つ。
export function createTeamCommands({
  gateway,
  content,
  pageNavigation,
}: {
  gateway: TeamGateway;
  content: ContentFetcher;
  pageNavigation: Pick<PageNavigation, "go" | "replace">;
}) {
  // 届いた書き込みの結果(成功と拒否)を、届かなかった結果と同じ並びにする。
  const write = async <T>(
    run: (session: Session) => PromiseLike<QueryOutcome<TeamWrite<T>>>,
  ): Promise<TeamResult<T>> => {
    const result = await content.fetchContent(run);
    return result.status === "ok" ? result.data : result;
  };
  return {
    // 自分のユーザー名。決めていなければnull。
    loadUserName: () =>
      content.fetchContent(({ userId }) => gateway.userName(userId)),
    loadTeams: () => content.fetchContent(() => readTeams(gateway)),
    loadTeam: (teamId: string) =>
      content.fetchContent(({ userId }) => readTeam(gateway, userId, teamId)),
    changeUserName: (name: string) =>
      write(({ userId }) => gateway.updateUserName(userId, name)),
    createTeam: (name: string) => write(() => gateway.createTeam(name)),
    joinTeam: (inviteCode: string) =>
      write(() => gateway.joinTeam(normalizeInviteCode(inviteCode))),
    renameTeam: (teamId: string, name: string) =>
      write(() => gateway.renameTeam(teamId, name)),
    deleteTeam: (teamId: string) => write(() => gateway.deleteTeam(teamId)),
    issueInviteCode: (teamId: string) =>
      write(() => gateway.issueInviteCode(teamId)),
    deleteInviteCode: (teamId: string) =>
      write(() => gateway.deleteInviteCode(teamId)),
    leaveTeam: (teamId: string) =>
      write(({ userId }) => gateway.removeMember(teamId, userId)),
    removeMember: (teamId: string, userId: string) =>
      write(() => gateway.removeMember(teamId, userId)),
    setMemberRole: (teamId: string, userId: string, role: TeamRole) =>
      write(() => gateway.setMemberRole(teamId, userId, role)),
    // 作成・加入の後に、ページを読み込み直さずにそのチームの画面へ進む。
    enterTeam: (teamId: string) => pageNavigation.go(teamPath(teamId)),
    // 脱退・削除の後に、戻る操作でその画面に戻らないように、一覧へ置き換えで移る(ページは読み込み直さない)。
    leaveToList: () => pageNavigation.replace(TEAMS_PATH),
  };
}
