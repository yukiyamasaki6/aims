// チームの読み込みと操作の手続き、所属するチームとそのメンバーの一覧。
// 外部の引数名、列、拒否の見分け方は、ここだけが知る。
// 通信の可否、サインインの確認、時間の上限、結果の写し方は、通信が要る操作の手続き(`action`の`fetchContent`)が持つ。
import { type ContentFetcher, type FetchResult, whenOnlineOf } from "@/action";
import { type InviteCode, type InviteMatch, inviteCodeOf } from "@/invitation";
import { framePathOf, TEAM_FRAME_PATH, TEAMS_JOIN_PATH } from "@/routes";
import {
  type DatabaseGateway,
  type DbRefusal,
  type DbResponse,
  type DbSchemaOf,
  type FunctionsOf,
  failureOfResponses,
  isRefusal,
  type QueryOutcome,
  TEAM_ADMIN_REQUIRED,
} from "@/server";
import type { Preparation } from "@/shell";
import type { Connectivity, Visibility } from "@/signals";
import type { DeviceStorage } from "@/storage";
import { peopleTeamsOf, type ServerPeopleTeam } from "./people";
import {
  type ServerTeam,
  type TeamResult,
  type TeamRole,
  type TeamView,
  type TeamWrite,
  teamIdOfPath,
  teamJoinKeyOf,
  teamKeyOf,
  teamOf,
} from "./team";
import { createTeamList } from "./team-list";
import { createTeamSectionState } from "./team-section-state";

type IssueInviteCode = FunctionsOf<"teams">["issue_team_invite_code"];

// SQLは無期限を表すnullを受け付け、無期限の期限もnullで返すが、生成型では数値と文字列だけになるため、引数と戻り値を補う。
type TeamFunctions = {
  issue_team_invite_code: Omit<IssueInviteCode, "Args" | "Returns"> & {
    Args: Omit<IssueInviteCode["Args"], "p_valid_seconds"> & {
      p_valid_seconds: number | null;
    };
    Returns: { code: string; expires_at: string | null }[];
  };
};

export type TeamsDatabase = DatabaseGateway<DbSchemaOf<"teams", TeamFunctions>>;

// 問い合わせの列。
const TEAM_COLUMNS =
  "id, name, team_invites(code, expires_at), team_members(user_id, role, users(name))";
const PEOPLE_COLUMNS = "id, name, team_members(user_id, users(name))";

// 招待の照会と加入で、招待コードに一致するチームが無い拒否。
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

// 書き込みの応答を結果に写す。管理者が自分1人の拒否は、届いた結果として返す。
async function writeOf<T>(
  request: Promise<DbResponse>,
  read: (data: unknown) => T,
): Promise<QueryOutcome<TeamWrite<T>>> {
  const response = await request;
  if (isRefusal(response, TEAM_ADMIN_REQUIRED)) {
    return { status: "ok", data: { status: "sole-admin" } };
  }
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: { status: "ok", data: read(response.data) },
    }
  );
}

// 招待コードを使う呼び出しの応答を結果に写す。
async function matchOf<T>(
  request: Promise<DbResponse>,
  read: (data: unknown) => T,
): Promise<QueryOutcome<InviteMatch<T>>> {
  const response = await request;
  if (isRefusal(response, NO_MATCH)) {
    return { status: "ok", data: { matched: false } };
  }
  return (
    failureOfResponses([response]) ?? {
      status: "ok",
      data: { matched: true, value: read(response.data) },
    }
  );
}

// 内容を返さない書き込みの結果。
const doneOf = (request: Promise<DbResponse>) => writeOf(request, () => null);

// 発行の応答(コードと期限の1行)から、発行したコードを読む。
const issuedOf = (data: unknown): InviteCode => {
  const [row] = data as { code: string; expires_at: string | null }[];
  return { code: row.code, expiresAt: row.expires_at };
};

const idOf = (data: unknown) => data as string;

type Session = { userId: string };

export type Teams = ReturnType<typeof createTeams>;

// 参加の前に示す、招待の先のチーム。
export type TeamInvitation = {
  name: string;
  adminNames: string[];
  memberCount: number;
};

export function createTeams(deps: {
  database: TeamsDatabase;
  content: ContentFetcher;
  connectivity: Connectivity;
  visibility: Visibility;
  storage: Pick<DeviceStorage, "local">;
  // 一覧が変わり得る操作の結果が出たことを知らせる(点数一覧と最近の活動の読み直し)。
  onChanged: () => void;
}) {
  const { database, content, connectivity, visibility } = deps;

  // 届いた書き込みの結果(成功と拒否)を、届かなかった結果と同じ並びにする。
  const write = async <T>(
    run: (session: Session) => PromiseLike<QueryOutcome<TeamWrite<T>>>,
  ): Promise<TeamResult<T>> => {
    const result = await content.fetchContent(run);
    return result.status === "ok" ? result.data : result;
  };

  const whenOnline = whenOnlineOf(connectivity);
  // 所属するチームとそのメンバーの一覧。
  const list = createTeamList(() =>
    content.fetchContent(({ userId }) =>
      readOf(
        database.select({ table: "teams", columns: PEOPLE_COLUMNS }),
        (data) => peopleTeamsOf(data as ServerPeopleTeam[], userId),
      ),
    ),
  );

  // 一覧が変わり得る操作は、結果の種類によらず(結果が分からないときもあるため)一覧の読み直しを始めて知らせてから、結果を返す。読み直しは待たない。
  const thenRefreshList = async <T>(operation: Promise<T>): Promise<T> => {
    const result = await operation;
    list.refresh();
    deps.onChanged();
    return result;
  };

  // 1つのチーム。見つからない(読めない)チームはnull。team_invitesはチームごとに0か1行で、管理者でなければ行の判定によりnullになる。
  const loadTeam = (teamId: string) =>
    content.fetchContent(({ userId }) =>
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
    );

  // 招待の先のチームの名前と、名前を決めた管理者の名前(加わった順)と、メンバーの人数。参加はしない。
  const lookupInvite = (inviteCode: string) =>
    content.fetchContent(() =>
      matchOf(
        database.rpc("lookup_team_invite", {
          p_invite_code: inviteCode,
        }),
        (data): TeamInvitation => {
          const [row] =
            data as FunctionsOf<"teams">["lookup_team_invite"]["Returns"];
          return {
            name: row.name,
            adminNames: row.admin_names,
            memberCount: row.member_count,
          };
        },
      ),
    );

  return {
    list,
    section: createTeamSectionState(deps.storage),
    // サインイン済みの文書の起動時に呼ぶ。一覧を1回読み、通信の復帰と、画面が見える状態になったときに読み直す(ラウンドの一括の取得と同じ時点)。やめる関数を返す。
    start() {
      let started = true;
      list.refresh();
      const stopWatching = connectivity.onOnline(list.refresh);
      visibility.onVisible(() => {
        if (started) list.refresh();
      });
      return () => {
        started = false;
        stopWatching();
      };
    },
    whenOnline,
    loadTeam,
    lookupInvite,
    // 画面を描く前に要る内容の準備を始める。チームの準備が要らない経路はnull。
    prepare(url: URL): Preparation | null {
      if (url.pathname === TEAMS_JOIN_PATH) {
        const code = inviteCodeOf(url.searchParams);
        return { key: teamJoinKeyOf(code), result: lookupInvite(code) };
      }
      if (framePathOf(url.pathname) !== TEAM_FRAME_PATH) return null;
      const teamId = teamIdOfPath(url.pathname);
      return { key: teamKeyOf(teamId), result: loadTeam(teamId) };
    },
    // 作成は、チームのIDを返す。
    createTeam: (name: string) =>
      thenRefreshList(
        write(() =>
          writeOf(database.rpc("create_team", { p_name: name }), idOf),
        ),
      ),
    // 加入は、チームのIDを返す。
    joinTeam: (inviteCode: string) =>
      thenRefreshList(
        content.fetchContent(() =>
          matchOf(
            database.rpc("join_team", {
              p_invite_code: inviteCode,
            }),
            idOf,
          ),
        ),
      ),
    renameTeam: (teamId: string, name: string) =>
      thenRefreshList(
        write(() =>
          doneOf(
            database.rpc("rename_team", { p_team_id: teamId, p_name: name }),
          ),
        ),
      ),
    deleteTeam: (teamId: string) =>
      thenRefreshList(
        write(() => doneOf(database.rpc("delete_team", { p_team_id: teamId }))),
      ),
    // 有効期間は秒数で、無期限はnull。発行したコードと期限を返す。
    issueInviteCode: (
      teamId: string,
      seconds: number | null,
    ): Promise<FetchResult<InviteCode>> =>
      content.fetchContent(() =>
        readOf(
          database.rpc("issue_team_invite_code", {
            p_team_id: teamId,
            p_valid_seconds: seconds,
          }),
          issuedOf,
        ),
      ),
    deleteInviteCode: (teamId: string): Promise<FetchResult<null>> =>
      content.fetchContent(() =>
        readOf(
          database.rpc("delete_team_invite_code", { p_team_id: teamId }),
          () => null,
        ),
      ),
    leaveTeam: (teamId: string) =>
      thenRefreshList(
        write(({ userId }) =>
          doneOf(
            database.rpc("remove_team_member", {
              p_team_id: teamId,
              p_user_id: userId,
            }),
          ),
        ),
      ),
    removeMember: (teamId: string, userId: string) =>
      thenRefreshList(
        write(() =>
          doneOf(
            database.rpc("remove_team_member", {
              p_team_id: teamId,
              p_user_id: userId,
            }),
          ),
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
  };
}
