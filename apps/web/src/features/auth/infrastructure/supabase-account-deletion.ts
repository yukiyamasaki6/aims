// biome-ignore-all lint/style/useNamingConvention: 生成した型(types/supabase.ts)のスキーマの形(Functions、Tables)と同じ名前で宣言するため。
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

// チームの管理者の検査の拒否(check_violation)。アカウント削除で起きうるcheck_violationはこれだけである。
const SOLE_TEAM_ADMIN_CODE = "23514";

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
        return error.code === SOLE_TEAM_ADMIN_CODE
          ? { kind: "sole-team-admin" }
          : { kind: "failed" };
      } catch {
        return { kind: "failed" };
      }
    },
  };
}
