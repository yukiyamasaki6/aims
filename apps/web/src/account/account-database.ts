// アカウントの手続きが呼ぶデータベースの関数(持ち主が`account`の2つ)。どちらも投げず、結果は値で返す。
import type { DatabaseGateway, DbSchemaOf } from "@/server";

// 呼ぶのは関数の呼び出しだけである。
export type AccountDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"account">>,
  "rpc"
>;

type AccountDeletionResult =
  | { kind: "deleted" }
  | { kind: "sole-team-admin" }
  | { kind: "failed" };

export type AccountDeletion = {
  delete(expectedUserId: string): Promise<AccountDeletionResult>;
};

// Googleの解除の前に、メールの手段が無ければ作り、手段があるかを返す。
export type EmailIdentityPreparation = {
  ensure(): Promise<boolean>;
};

// 管理者が自分1人のチームによる拒否の文言(`raise exception`の本文)。同じcheck_violationのコードを、ラウンドの所有者の検査も使うため、文言で見分ける。
const SOLE_TEAM_ADMIN_MESSAGE = "team_admin_required";

// アカウント削除のDB関数(delete_account)を呼ぶ。関数は1トランザクションで、完了するか全く行われないかのどちらかである。
// 管理者が自分1人のチームによる拒否のほかは、拒否の理由・通信の失敗・結果不明を区別せず、一律に失敗とする。
export function createAccountDeletion(
  database: AccountDatabase,
): AccountDeletion {
  return {
    async delete(expectedUserId) {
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

// DBの関数`ensure_email_identity()`を呼ぶ。メールの手段が無ければ作る(冪等)。成功の応答のときだけ真を返す。
export function createEmailIdentityPreparation(
  database: AccountDatabase,
): EmailIdentityPreparation {
  return {
    ensure: async () => {
      try {
        const { error } = await database.rpc("ensure_email_identity", {});
        return !error;
      } catch {
        return false;
      }
    },
  };
}
