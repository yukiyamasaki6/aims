// 利用者向けの、通信が要る取得と操作の結果。不明(応答が届かない、時間切れ、確かめられない)は成功にせず、offlineかerrorにする。
export type FetchResult<T> =
  | { status: "ok"; data: T }
  | { status: "offline" }
  | { status: "error" };

// 利用者向けの結果のうち、okでないもの。
export type FetchFailure = Exclude<FetchResult<never>, { status: "ok" }>;

// 表示の状態。loadingは画面の状態で、取得の関数は返さない。
export type FetchView<T> = { status: "loading" } | FetchResult<T>;

// 取得・操作の失敗の結果。取得中に回線が落ちてオフラインになっていればofflineにし、
// 復帰のonlineイベントで再取得できるようにする。それ以外は原因を断定せずerrorにする。
export function fetchFailureOf(offline: boolean): FetchFailure {
  return offline ? { status: "offline" } : { status: "error" };
}
