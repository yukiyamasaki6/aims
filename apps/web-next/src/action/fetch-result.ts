import type { QueryOutcome } from "@/server";

// 利用者向けの、通信が要る取得と操作の結果。不明(応答が届かない、時間切れ、確かめられない)は成功にせず、offlineかerrorにする。
export type FetchResult<T> =
  | { status: "ok"; data: T }
  | { status: "offline" }
  | { status: "error" };

// 利用者向けの結果のうち、okでないもの。
export type FetchFailure = Exclude<FetchResult<never>, { status: "ok" }>;

// 1つの対象の取得の結果。見つからない(存在しない・読めない・削除済み)を返すのは、1つの対象の取得だけである。
export type DetailResult<T> = FetchResult<T> | { status: "not-found" };

// 表示の状態。loadingは画面の状態で、取得の関数は返さない。
export type FetchView<T> = { status: "loading" } | FetchResult<T>;
export type DetailView<T> = { status: "loading" } | DetailResult<T>;

// 通信失敗由来の結果。取得中に回線が落ちてオフラインになっていればofflineにし、
// 復帰のonlineイベントで再取得できるようにする。それ以外は原因を断定せずerrorにする。
export function commFailure(offline: boolean): FetchFailure {
  if (offline) return { status: "offline" };
  return { status: "error" };
}

// 問い合わせの結果の種類を、利用者向けの結果へ対応させる。失敗の種類を付けるのはここだけ。
// 認証の拒否は、取得の側でセッションを確かめ直した後に残ったものなので、ほかのエラーと同じくerrorにする。
// 回線の断はnavigator.onLineがfalseのときだけofflineとし、通信失敗は原因を断定せずerrorにする。
export function fetchResultOf<T>(
  outcome: QueryOutcome<T>,
  offline: boolean,
): FetchResult<T> {
  switch (outcome.status) {
    case "ok":
      return { status: "ok", data: outcome.data };
    case "comm-failure":
      return commFailure(offline);
    case "auth-rejected":
    case "failed":
      return { status: "error" };
  }
}
