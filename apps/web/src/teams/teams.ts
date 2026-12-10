// チームの読み込みと操作の手続き、操作の後の移動、チームのメンバーの照会。
// 外部の引数名、列、拒否の見分け方は、ここだけが知る。
// 通信の可否、サインインの確認、時間の上限、結果の写し方は、通信が要る操作の手続き(`action`の`fetchContent`)が持つ。
import {
  type ContentFetcher,
  type FetchResult,
  type WhenOnline,
  whenOnline,
} from "@/action";
import { TEAMS_PATH, teamPath } from "@/routes";
import {
  type DatabaseGateway,
  type DbRefusal,
  type DbResponse,
  type DbSchemaOf,
  failureOfResponses,
  isRefusal,
  type QueryOutcome,
  TEAM_ADMIN_REQUIRED,
} from "@/server";
import type { PageNavigation } from "@/shell";
import type { Connectivity } from "@/signals";
import { type People, peopleOf, type ServerPeopleTeam } from "./people";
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
} from "./team";

export type TeamsDatabase = DatabaseGateway<DbSchemaOf<"teams">>;

// 問い合わせの列。
export const TEAMS_COLUMNS = "id, name";
export const TEAM_COLUMNS =
  "id, name, team_invites(code), team_members(user_id, role, users(name))";
export const PEOPLE_COLUMNS = "id, name, team_members(user_id, users(name))";

// 加入で、招待コードに一致するチームが無い拒否。
const NO_MATCH: DbRefusal = {
  code: "PT409",
  raised: "team_invite_code_unmatched",
};

// 問い合わせの応答を結果に写す。`read`は成功の応答の内容を読む。
async function readOf<T>(
  request: Promise<DbResponse>,
  read: (data: unknown) => T,
): Promise<QueryOutcome<T>> {
  const response = await request;
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: read(response.data),
    }
  );
}

// 書き込みの応答を結果に写す。管理者が自分1人の拒否と、`noMatch`の拒否は、届いた結果として返す。
async function writeOf<T>(
  request: Promise<DbResponse>,
  read: (data: unknown) => T,
  noMatch?: DbRefusal,
): Promise<QueryOutcome<TeamWrite<T>>> {
  const response = await request;
  if (isRefusal(response, TEAM_ADMIN_REQUIRED)) {
    return { status: "ok", data: { status: "sole-admin" } };
  }
  if (noMatch && isRefusal(response, noMatch)) {
    return { status: "ok", data: { status: "no-match" } };
  }
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: { status: "ok", data: read(response.data) },
    }
  );
}

// 内容を返さない書き込みの結果。
const doneOf = (request: Promise<DbResponse>) => writeOf(request, () => null);

const idOf = (data: unknown) => data as string;

type Session = { userId: string };

export type Teams = ReturnType<typeof createTeams>;

export function createTeams(deps: {
  database: TeamsDatabase;
  content: ContentFetcher;
  pageNavigation: Pick<PageNavigation, "go" | "replace">;
  connectivity: Connectivity;
}) {
  const { database, content, pageNavigation, connectivity } = deps;

  // 取得の結果から、通信に使った利用者を除く。
  const load = async <T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<FetchResult<T>> => {
    const result = await content.fetchContent(run);
    return result.status === "ok"
      ? { status: "ok", data: result.data }
      : result;
  };

  // 届いた書き込みの結果(成功と拒否)を、届かなかった結果と同じ並びにする。
  const write = async <T>(
    run: (session: Session) => PromiseLike<QueryOutcome<TeamWrite<T>>>,
  ): Promise<TeamResult<T>> => {
    const result = await content.fetchContent(run);
    return result.status === "ok" ? result.data : result;
  };

  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ合図を呼ぶ。参照は変わらない(画面の読み直しの購読に使う)。
  const online: WhenOnline = (listener) => whenOnline(connectivity, listener);

  return {
    // 所属するチームごとのメンバー(所有者の候補、履歴の条件の選択肢)。
    fetchPeople: (): Promise<FetchResult<People>> =>
      load(({ userId }) =>
        readOf(
          database.select({ table: "teams", columns: PEOPLE_COLUMNS }),
          (data) => peopleOf(data as ServerPeopleTeam[], userId),
        ),
      ),
    whenOnline: online,
    // 自分のユーザー名。決めていなければnull。
    loadUserName: () =>
      load(({ userId }) =>
        readOf(
          database.select({
            table: "users",
            columns: "name",
            filters: [{ op: "eq", column: "id", value: userId }],
            single: "maybe",
          }),
          (data) => (data as { name: string | null } | null)?.name ?? null,
        ),
      ),
    // 所属するチームを名前の昇順で返す。
    loadTeams: () =>
      load(() =>
        readOf(
          database.select({ table: "teams", columns: TEAMS_COLUMNS }),
          (data) => sortedTeams(data as TeamSummary[]),
        ),
      ),
    // 1つのチーム。見つからない(読めない)チームはnull。team_invitesはチームごとに0か1行で、管理者でなければ行の判定によりnullになる。
    loadTeam: (teamId: string) =>
      load(({ userId }) =>
        readOf(
          database.select({
            table: "teams",
            columns: TEAM_COLUMNS,
            filters: [{ op: "eq", column: "id", value: teamId }],
            single: "maybe",
          }),
          (data): TeamView | null => {
            const row = data as ServerTeam | null;
            return row && { selfId: userId, team: teamOf(row) };
          },
        ),
      ),
    changeUserName: (name: string) =>
      write(({ userId }) =>
        doneOf(
          database.update({
            table: "users",
            values: { name },
            filters: [{ op: "eq", column: "id", value: userId }],
          }),
        ),
      ),
    // 作成と加入は、チームのIDを返す。
    createTeam: (name: string) =>
      write(() => writeOf(database.rpc("create_team", { p_name: name }), idOf)),
    joinTeam: (inviteCode: string) =>
      write(() =>
        writeOf(
          database.rpc("join_team", {
            p_invite_code: normalizeInviteCode(inviteCode),
          }),
          idOf,
          NO_MATCH,
        ),
      ),
    renameTeam: (teamId: string, name: string) =>
      write(() =>
        doneOf(
          database.rpc("rename_team", { p_team_id: teamId, p_name: name }),
        ),
      ),
    deleteTeam: (teamId: string) =>
      write(() => doneOf(database.rpc("delete_team", { p_team_id: teamId }))),
    issueInviteCode: (teamId: string) =>
      write(() =>
        doneOf(database.rpc("issue_team_invite_code", { p_team_id: teamId })),
      ),
    deleteInviteCode: (teamId: string) =>
      write(() =>
        doneOf(database.rpc("delete_team_invite_code", { p_team_id: teamId })),
      ),
    leaveTeam: (teamId: string) =>
      write(({ userId }) =>
        doneOf(
          database.rpc("remove_team_member", {
            p_team_id: teamId,
            p_user_id: userId,
          }),
        ),
      ),
    removeMember: (teamId: string, userId: string) =>
      write(() =>
        doneOf(
          database.rpc("remove_team_member", {
            p_team_id: teamId,
            p_user_id: userId,
          }),
        ),
      ),
    setMemberRole: (teamId: string, userId: string, role: TeamRole) =>
      write(() =>
        doneOf(
          database.rpc("set_team_member_role", {
            p_team_id: teamId,
            p_user_id: userId,
            p_role: role,
          }),
        ),
      ),
    // 作成・加入の後に、ページを読み込み直さずにそのチームの画面へ進む。
    enterTeam: (teamId: string) => pageNavigation.go(teamPath(teamId)),
    // 脱退・削除の後に、戻る操作でその画面に戻らないように、一覧へ置き換えで移る(ページは読み込み直さない)。
    leaveToList: () => pageNavigation.replace(TEAMS_PATH),
  };
}
