import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import { failureOfResponses } from "@/shared/fetching/db-response-outcome";
import type { QueryOutcome } from "@/shared/fetching/fetch-result";
import type { Database } from "@/types/supabase";
import type { TeamGateway } from "../application/team-commands";
import type { ServerTeam, TeamSummary, TeamWrite } from "../domain/team";

type Full = Database["public"];

// チームが使うデータベースのスキーマの部分。生成した型の部分集合で、列の定義は手で書かない。
export type TeamsDbSchema = {
  Functions: Pick<
    Full["Functions"],
    | "create_team"
    | "join_team"
    | "rename_team"
    | "delete_team"
    | "issue_team_invite_code"
    | "delete_team_invite_code"
    | "remove_team_member"
    | "set_team_member_role"
  >;
  Tables: {
    users: { Row: Pick<Full["Tables"]["users"]["Row"], "id" | "name"> };
    teams: { Row: Pick<Full["Tables"]["teams"]["Row"], "id"> };
  };
};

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
export function createSupabaseTeamGateway(
  database: DatabaseGateway<TeamsDbSchema>,
): TeamGateway {
  return {
    userName: (userId) =>
      readOf(
        database.select({
          table: "users",
          columns: "name",
          filters: [{ op: "eq", column: "id", value: userId }],
          single: "maybe",
        }),
        (data) => (data as { name: string | null } | null)?.name ?? null,
      ),
    teams: () =>
      readOf(
        database.select({ table: "teams", columns: "id, name" }),
        (data) => data as TeamSummary[],
      ),
    // team_invitesはチームごとに0か1行で、管理者でなければRLSによりnullになる。
    team: (teamId) =>
      readOf(
        database.select({
          table: "teams",
          columns:
            "id, name, team_invites(code), team_members(user_id, role, users(name))",
          filters: [{ op: "eq", column: "id", value: teamId }],
          single: "maybe",
        }),
        (data) => data as ServerTeam | null,
      ),
    updateUserName: (userId, name) =>
      doneOf(
        database.update({
          table: "users",
          values: { name },
          filters: [{ op: "eq", column: "id", value: userId }],
        }),
      ),
    createTeam: (name) =>
      writeOf(database.rpc("create_team", { p_name: name }), idOf),
    joinTeam: (inviteCode) =>
      writeOf(
        database.rpc("join_team", { p_invite_code: inviteCode }),
        idOf,
        NO_MATCH,
      ),
    renameTeam: (teamId, name) =>
      doneOf(database.rpc("rename_team", { p_team_id: teamId, p_name: name })),
    deleteTeam: (teamId) =>
      doneOf(database.rpc("delete_team", { p_team_id: teamId })),
    issueInviteCode: (teamId) =>
      doneOf(database.rpc("issue_team_invite_code", { p_team_id: teamId })),
    deleteInviteCode: (teamId) =>
      doneOf(database.rpc("delete_team_invite_code", { p_team_id: teamId })),
    removeMember: (teamId, userId) =>
      doneOf(
        database.rpc("remove_team_member", {
          p_team_id: teamId,
          p_user_id: userId,
        }),
      ),
    setMemberRole: (teamId, userId, role) =>
      doneOf(
        database.rpc("set_team_member_role", {
          p_team_id: teamId,
          p_user_id: userId,
          p_role: role,
        }),
      ),
  };
}
