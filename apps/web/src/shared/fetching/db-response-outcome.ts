import type { DbResponse } from "@/lib/supabase/contract/database";
import type { QueryFailure } from "./fetch-result";

// 応答の失敗を結果の種類に写す。errorがある応答を失敗とし、複数あれば先頭を使う。失敗が無ければundefined。
// 通信失敗はpostgrest-jsが例外にせず、errorを付けたstatus 0で返す。error.messageの文字列には依存しない。
// 認証の拒否は、セッションの問題かが応答だけでは決まらないため、取得の側で更新を強制して確かめる(content-fetcher.ts)。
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
