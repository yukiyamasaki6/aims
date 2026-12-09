// 問い合わせの結果の種類。外部の応答の形は持たず、インフラ層が応答をこの種類へ写す。
export type QueryOutcome<T> =
  | { status: "ok"; data: T }
  // 認証の拒否。セッションの問題かは応答だけでは決まらないため、取得の側で更新を強制して確かめる。
  | { status: "auth-rejected" }
  | { status: "comm-failure" }
  | { status: "failed" };

// 問い合わせの結果のうち、okでないもの。
export type QueryFailure = Exclude<QueryOutcome<never>, { status: "ok" }>;

export type FetchResult<T> =
  | { status: "ok"; data: T }
  | { status: "offline" }
  | { status: "error" };

// 利用者向けの取得の結果のうち、okでないもの。
export type FetchFailure = Exclude<FetchResult<never>, { status: "ok" }>;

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
