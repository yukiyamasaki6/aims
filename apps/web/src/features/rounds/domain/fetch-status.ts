import type { FetchResult } from "@/shared/fetching/fetch-result";

// 1つのラウンドの取得の結果。見つからない(存在しない・読めない・削除済み)を返すのは詳細の取得だけである。
export type DetailResult<T> = FetchResult<T> | { status: "not-found" };

// loadingは画面の状態で、取得関数は返さない。
export type FetchView<T> = { status: "loading" } | FetchResult<T>;

export type DetailView<T> = { status: "loading" } | DetailResult<T>;

// 取得中か、取得に失敗した(okでない)とき、保存済みがあれば、保存済みをokとして見せる。取得できたら取得の結果を見せる。
export function withSaved<T>(
  view: FetchView<T>,
  saved: T | null,
): FetchView<T> {
  if (view.status === "ok" || saved === null) return view;
  return { status: "ok", data: saved };
}
