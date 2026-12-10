import type { DatabaseGateway } from "@/lib/supabase/contract/database";
import type { Database } from "@/types/supabase";
import type {
  AccountDeletion,
  AccountDeletionResult,
} from "../application/delete-account";

// アカウント削除が使うデータベースのスキーマの部分。生成した型の部分集合で、定義は手で書かない。
export type AccountDeletionDbSchema = {
  Functions: Pick<Database["public"]["Functions"], "delete_account">;
  Tables: Record<never, never>;
};

// 管理者が自分1人のチームによる拒否の文言(`raise exception`の本文)。同じcheck_violationのコードを、ラウンドの所有者の検査も使うため、文言で見分ける。
const SOLE_TEAM_ADMIN_MESSAGE = "team_admin_required";

// アカウント削除のDB関数(delete_account)を呼ぶ。関数は1トランザクションで、完了するか全く行われないかのどちらかである。
// 管理者が自分1人のチームによる拒否のほかは、拒否の理由・通信の失敗・結果不明を区別せず、一律に失敗とする。
export function createSupabaseAccountDeletion(
  database: DatabaseGateway<AccountDeletionDbSchema>,
): AccountDeletion {
  return {
    async delete(expectedUserId): Promise<AccountDeletionResult> {
      try {
        const { error } = await database.rpc("delete_account", {
          expected_user_id: expectedUserId,
        });
        if (!error) return { kind: "deleted" };
        return error.message === SOLE_TEAM_ADMIN_MESSAGE
          ? { kind: "sole-team-admin" }
          : { kind: "failed" };
      } catch {
        return { kind: "failed" };
      }
    },
  };
}
