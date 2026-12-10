// チームの読み込みと操作の手続き、操作の後の移動、チームのメンバーの照会。
// 通信の可否、サインインの確認、時間の上限、結果の写し方は、通信が要る操作の手続き(`action`の`fetchContent`)が持つ。
import {
  type ContentFetcher,
  type FetchResult,
  type WhenOnline,
  whenOnline,
} from "@/action";
import { TEAMS_PATH, teamPath } from "@/routes";
import type { QueryOutcome } from "@/server";
import type { PageNavigation } from "@/shell";
import type { Connectivity } from "@/signals";
import type { People } from "./people";
import {
  normalizeInviteCode,
  sortedTeams,
  type TeamResult,
  type TeamRole,
  type TeamSummary,
  type TeamView,
  type TeamWrite,
  teamOf,
} from "./team";
import { createTeamQueries, type TeamsDatabase } from "./team-queries";

type Session = { userId: string };

// 取得の結果から、通信に使った利用者を除く。
function resultOf<T>(
  result: FetchResult<T> & { userId?: string },
): FetchResult<T> {
  return result.status === "ok" ? { status: "ok", data: result.data } : result;
}

export type Teams = ReturnType<typeof createTeams>;

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 手続きを依存(接続、取得の手続き、移動、通信の状態)とともに閉じ込めるファクトリで、内側の関数は個々に上限内である。
export function createTeams(deps: {
  database: TeamsDatabase;
  content: ContentFetcher;
  pageNavigation: Pick<PageNavigation, "go" | "replace">;
  connectivity: Connectivity;
}) {
  const { content, pageNavigation, connectivity } = deps;
  const queries = createTeamQueries(deps.database);

  const load = async <T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<FetchResult<T>> => resultOf(await content.fetchContent(run));

  // 届いた書き込みの結果(成功と拒否)を、届かなかった結果と同じ並びにする。
  const write = async <T>(
    run: (session: Session) => PromiseLike<QueryOutcome<TeamWrite<T>>>,
  ): Promise<TeamResult<T>> => {
    const result = await content.fetchContent(run);
    return result.status === "ok" ? result.data : result;
  };

  // 所属するチームを名前の昇順で返す。
  const readTeams = async (): Promise<QueryOutcome<TeamSummary[]>> => {
    const result = await queries.teams();
    if (result.status !== "ok") return result;
    return { status: "ok", data: sortedTeams(result.data) };
  };

  // 見つからないチームはnull。
  const readTeam = async (
    selfId: string,
    teamId: string,
  ): Promise<QueryOutcome<TeamView | null>> => {
    const result = await queries.team(teamId);
    if (result.status !== "ok") return result;
    const row = result.data;
    return { status: "ok", data: row && { selfId, team: teamOf(row) } };
  };

  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ合図を呼ぶ。参照は変わらない(画面の読み直しの購読に使う)。
  const online: WhenOnline = (listener) => whenOnline(connectivity, listener);

  return {
    // 所属するチームごとのメンバー(所有者の候補、履歴の条件の選択肢)。
    fetchPeople: (): Promise<FetchResult<People>> =>
      load(({ userId }) => queries.people(userId)),
    whenOnline: online,
    // 自分のユーザー名。決めていなければnull。
    loadUserName: () => load(({ userId }) => queries.userName(userId)),
    loadTeams: () => load(() => readTeams()),
    loadTeam: (teamId: string) =>
      load(({ userId }) => readTeam(userId, teamId)),
    changeUserName: (name: string) =>
      write(({ userId }) => queries.updateUserName(userId, name)),
    createTeam: (name: string) => write(() => queries.createTeam(name)),
    joinTeam: (inviteCode: string) =>
      write(() => queries.joinTeam(normalizeInviteCode(inviteCode))),
    renameTeam: (teamId: string, name: string) =>
      write(() => queries.renameTeam(teamId, name)),
    deleteTeam: (teamId: string) => write(() => queries.deleteTeam(teamId)),
    issueInviteCode: (teamId: string) =>
      write(() => queries.issueInviteCode(teamId)),
    deleteInviteCode: (teamId: string) =>
      write(() => queries.deleteInviteCode(teamId)),
    leaveTeam: (teamId: string) =>
      write(({ userId }) => queries.removeMember(teamId, userId)),
    removeMember: (teamId: string, userId: string) =>
      write(() => queries.removeMember(teamId, userId)),
    setMemberRole: (teamId: string, userId: string, role: TeamRole) =>
      write(() => queries.setMemberRole(teamId, userId, role)),
    // 作成・加入の後に、ページを読み込み直さずにそのチームの画面へ進む。
    enterTeam: (teamId: string) => pageNavigation.go(teamPath(teamId)),
    // 脱退・削除の後に、戻る操作でその画面に戻らないように、一覧へ置き換えで移る(ページは読み込み直さない)。
    leaveToList: () => pageNavigation.replace(TEAMS_PATH),
  };
}
