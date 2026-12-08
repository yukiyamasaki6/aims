// biome-ignore-all lint/style/useNamingConvention: 生成した型(types/supabase.ts)のスキーマの形(Functions、Tables、Row)と同じ名前で宣言するため。

import type { QueryOutcome } from "@/features/rounds";
import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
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

// チームの管理者の検査の拒否(check_violation)。
const SOLE_ADMIN_CODE = "23514";

// 加入で、招待コードに一致するチームが無い拒否(PT403)。名前を決めていない利用者は加入の画面に着かないため、PT403は一致なしとして扱う。
const NO_MATCH_CODE = "PT403";

// 応答の失敗を結果の種類に写す。通信失敗はpostgrest-jsが例外にせずstatus 0で返す。認証の拒否は取得の手続きが確かめ直す。分け方はラウンドの`db-response-outcome.ts`と同じ。
function failureOf(response: DbResponse): QueryOutcome<never> | null {
  if (response.status === 0) return { status: "comm-failure" };
  if (response.status === 401 || response.error?.code === "PGRST301") {
    return { status: "auth-rejected" };
  }
  return response.error ? { status: "failed" } : null;
}

// 問い合わせの応答を結果に写す。`read`は成功の応答の内容を読む。
async function readOf<T>(
  request: Promise<DbResponse>,
  read: (data: unknown) => T,
): Promise<QueryOutcome<T>> {
  const response = await request;
  return failureOf(response) ?? { status: "ok", data: read(response.data) };
}

// 書き込みの応答を結果に写す。管理者が自分1人の拒否と、`noMatchCode`の拒否は、届いた結果として返す。
async function writeOf<T>(
  request: Promise<DbResponse>,
  read: (data: unknown) => T,
  noMatchCode?: string,
): Promise<QueryOutcome<TeamWrite<T>>> {
  const response = await request;
  const code = response.error?.code;
  if (code === SOLE_ADMIN_CODE) {
    return { status: "ok", data: { status: "sole-admin" } };
  }
  if (noMatchCode !== undefined && code === noMatchCode) {
    return { status: "ok", data: { status: "no-match" } };
  }
  return (
    failureOf(response) ?? {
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
        NO_MATCH_CODE,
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
