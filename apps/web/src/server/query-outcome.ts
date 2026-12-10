import type { DbResponse } from "./database";

// 問い合わせの結果の種類。外部の応答の形は持たず、各能力が応答をこの種類へ写す。
export type QueryOutcome<T> =
  | { status: "ok"; data: T }
  // 認証の拒否。セッションの問題かは応答だけでは決まらないため、取得の側で更新を強制して確かめる。
  | { status: "auth-rejected" }
  | { status: "comm-failure" }
  | { status: "failed" };

// 問い合わせの結果のうち、okでないもの。
type QueryFailure = Exclude<QueryOutcome<never>, { status: "ok" }>;

// 応答の失敗を結果の種類に写す。errorがある応答を失敗とし、複数あれば先頭を使う。失敗が無ければundefined。
// 通信失敗はpostgrest-jsが例外にせず、errorを付けたstatus 0で返す。error.messageの文字列には依存しない。
// 認証の拒否は、セッションの問題かが応答だけでは決まらないため、取得の側で更新を強制して確かめる。
export function failureOfResponses(
  responses: readonly DbResponse[],
): QueryFailure | undefined {
  const failed = responses.find((r) => r.error);
  if (!failed) return undefined;
  if (failed.status === 0) return { status: "comm-failure" };
  if (failed.status === 401 || failed.error?.code === "PGRST301") {
    return { status: "auth-rejected" };
  }
  return { status: "failed" };
}
