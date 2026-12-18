// 約束：サーバーの関数の持ち主の表。生成型にある全ての関数に、持ち主を1つ書く。
// 持ち主は、関数を呼ぶ最上位の単位か、次の2つの区分である。
// - internal：端末に公開しない関数(ほかの関数の内部、認証の仕組み、復元の手順だけが呼ぶ)。authenticatedに実行の権限が無い。
// - policy：行の判定(RLSのポリシー)だけが使う関数。authenticatedに実行の権限があるが、端末は呼ばない。
// 表のキーの過不足は型検査が止め(生成型に関数を足したら、ここに行を足す)、持ち主は構造上1つになる。
// 表とデータベースの権限の表(supabase/tests/rls_matrix.sql)の照合は、単体テストが確かめる。
import type { Database } from "@/database-types";

type Functions = Database["public"]["Functions"];

type FunctionOwner =
  | "rounds"
  | "history"
  | "teams"
  | "profile"
  | "account"
  | "internal"
  | "policy";

export const FUNCTION_OWNER = {
  // 記録の送信(作成、変更、無効化、矢の記録と消去)と、一括の取得。
  create_round: "rounds",
  update_round: "rounds",
  disable_round: "rounds",
  create_distance: "rounds",
  update_distance: "rounds",
  disable_distance: "rounds",
  record_shots: "rounds",
  clear_shots: "rounds",
  owned_rounds: "rounds",
  // プリセットの書き込み。
  save_round_as_preset: "rounds",
  // 所有者の操作。
  issue_round_invite_code: "rounds",
  delete_round_invite_code: "rounds",
  join_round: "rounds",
  lookup_round_invite: "rounds",
  leave_round: "rounds",
  split_round: "rounds",
  set_round_owner_number: "rounds",
  // 履歴の一覧とCSVの出力。
  rounds_list: "history",
  distances_list: "history",
  rounds_export: "history",
  // チームの操作。
  create_team: "teams",
  join_team: "teams",
  lookup_team_invite: "teams",
  rename_team: "teams",
  delete_team: "teams",
  issue_team_invite_code: "teams",
  delete_team_invite_code: "teams",
  remove_team_member: "teams",
  set_team_member_role: "teams",
  // 退会と、Googleの追加の後のメールの手段の確認。
  delete_account: "account",
  ensure_email_identity: "account",
  // 行の判定。
  owned_round_ids: "policy",
  is_team_member: "policy",
  is_team_admin: "policy",
  // 端末に公開しない関数。
  history_rounds: "internal",
  is_round_editor: "internal",
  shot_fits: "internal",
  distance_config_over_limit: "internal",
  distance_subtotal: "internal",
  distance_total_limit: "internal",
  email_otp_access_token_hook: "internal",
  purge_account: "internal",
} as const satisfies Record<keyof Functions, FunctionOwner>;

// 端末から関数を呼ぶ持ち主。
export type CallerOwner = Exclude<FunctionOwner, "internal" | "policy">;

// 持ち主Oが呼べる関数の、生成型の引数と戻り値。
export type FunctionsOf<O extends FunctionOwner> = {
  [K in keyof Functions as (typeof FUNCTION_OWNER)[K] extends O
    ? K
    : never]: Functions[K];
};
