// チームの問い合わせと書き込み。接続の応答を結果の種類に写す。外部の引数名、列、拒否の見分け方はここだけが知る。
import {
  type DatabaseGateway,
  type DbResponse,
  type DbSchemaOf,
  failureOfResponses,
  type QueryOutcome,
} from "@/server";
import { type People, peopleOf, type ServerPeopleTeam } from "./people";
import type { ServerTeam, TeamRole, TeamSummary, TeamWrite } from "./team";

export type TeamsDatabase = DatabaseGateway<DbSchemaOf<"teams">>;

// 問い合わせの列。
export const TEAMS_COLUMNS = "id, name";
export const TEAM_COLUMNS =
  "id, name, team_invites(code), team_members(user_id, role, users(name))";
export const PEOPLE_COLUMNS = "id, name, team_members(user_id, users(name))";

// 拒否の種類は、コードと文言(`raise exception`の本文)の組で見分ける(docs/security.mdの「DBの拒否」)。
type Refusal = { code: string; raised: string };

// 管理者が1人以上いることの検査の拒否。
const SOLE_ADMIN: Refusal = { code: "23514", raised: "team_admin_required" };

// 加入で、招待コードに一致するチームが無い拒否。
const NO_MATCH: Refusal = {
  code: "PT409",
  raised: "team_invite_code_unmatched",
};

function isRefusal(response: DbResponse, refusal: Refusal | undefined) {
  return (
    refusal !== undefined &&
    response.error?.code === refusal.code &&
    response.error.message === refusal.raised
  );
}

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
  noMatch?: Refusal,
): Promise<QueryOutcome<TeamWrite<T>>> {
  const response = await request;
  if (isRefusal(response, SOLE_ADMIN)) {
    return { status: "ok", data: { status: "sole-admin" } };
  }
  if (isRefusal(response, noMatch)) {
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

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 問い合わせと書き込みの組み立てを閉じ込めるファクトリで、内側の関数は個々に上限内である。
export function createTeamQueries(database: TeamsDatabase) {
  return {
    // 利用者の名前。決めていなければnull。
    userName: (userId: string) =>
      readOf(
        database.select({
          table: "users",
          columns: "name",
          filters: [{ op: "eq", column: "id", value: userId }],
          single: "maybe",
        }),
        (data) => (data as { name: string | null } | null)?.name ?? null,
      ),
    // 呼び出し元が所属するチーム。
    teams: () =>
      readOf(
        database.select({ table: "teams", columns: TEAMS_COLUMNS }),
        (data) => data as TeamSummary[],
      ),
    // 1つのチーム。呼び出し元が読めなければnull。team_invitesはチームごとに0か1行で、管理者でなければ行の判定によりnullになる。
    team: (teamId: string) =>
      readOf(
        database.select({
          table: "teams",
          columns: TEAM_COLUMNS,
          filters: [{ op: "eq", column: "id", value: teamId }],
          single: "maybe",
        }),
        (data) => data as ServerTeam | null,
      ),
    // 呼び出し元が所属するチームごとのメンバー。
    people: (selfId: string): Promise<QueryOutcome<People>> =>
      readOf(
        database.select({ table: "teams", columns: PEOPLE_COLUMNS }),
        (data) => peopleOf(data as ServerPeopleTeam[], selfId),
      ),
    updateUserName: (userId: string, name: string) =>
      doneOf(
        database.update({
          table: "users",
          values: { name },
          filters: [{ op: "eq", column: "id", value: userId }],
        }),
      ),
    // 作成と加入は、チームのIDを返す。
    createTeam: (name: string) =>
      writeOf(database.rpc("create_team", { p_name: name }), idOf),
    joinTeam: (inviteCode: string) =>
      writeOf(
        database.rpc("join_team", { p_invite_code: inviteCode }),
        idOf,
        NO_MATCH,
      ),
    renameTeam: (teamId: string, name: string) =>
      doneOf(database.rpc("rename_team", { p_team_id: teamId, p_name: name })),
    deleteTeam: (teamId: string) =>
      doneOf(database.rpc("delete_team", { p_team_id: teamId })),
    issueInviteCode: (teamId: string) =>
      doneOf(database.rpc("issue_team_invite_code", { p_team_id: teamId })),
    deleteInviteCode: (teamId: string) =>
      doneOf(database.rpc("delete_team_invite_code", { p_team_id: teamId })),
    removeMember: (teamId: string, userId: string) =>
      doneOf(
        database.rpc("remove_team_member", {
          p_team_id: teamId,
          p_user_id: userId,
        }),
      ),
    setMemberRole: (teamId: string, userId: string, role: TeamRole) =>
      doneOf(
        database.rpc("set_team_member_role", {
          p_team_id: teamId,
          p_user_id: userId,
          p_role: role,
        }),
      ),
  };
}
