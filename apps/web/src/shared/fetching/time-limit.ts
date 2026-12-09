import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import { commFailure, type FetchFailure } from "./fetch-result";

// 取得・操作の通信と、端末の保存の読み出しの待ちの上限。超えたら原因を断定せずに失敗として再試行できるようにする（遅れて届いた結果は捨てる）。
// 上限を設けるのは、navigator.onLineがtrueのまま通信できない場合、アクセストークンが期限切れだと
// 認証の読み取りの更新の再試行だけで約25秒（SDKの内部で、設定で変えられない）、通信が応答しないと数分止まるため。
// サインアウトの上限は認証の機能が持つ。
export const FETCH_TIMEOUT_MS = 10_000;

// 時間切れを表す値。
export const TIMED_OUT: unique symbol = Symbol("timed-out");

// `ms`の間に`promise`が終わらなければTIMED_OUTを返す。終われば時計を取り消す。
export function withinTime<T>(
  clock: Clock,
  promise: Promise<T>,
  ms: number,
): Promise<T | typeof TIMED_OUT> {
  let cancel: (() => void) | undefined;
  const expired = new Promise<typeof TIMED_OUT>((resolve) => {
    cancel = clock.after(ms, () => resolve(TIMED_OUT));
  });
  return Promise.race([promise, expired]).finally(() => cancel?.());
}

// 取得・操作の通信(端末の保存の読み出しを含むことがある)の全体を、開始からFETCH_TIMEOUT_MSで打ち切る。
// 端末の保存(IndexedDB)の待ちは時間制限を持たず、古い版のタブが保存の版更新を塞ぐと「読み込み中」に固定されるため、その待ちも含めて打ち切る。
// 打ち切った時点の通信の可否で、offlineかerrorを返す。打ち切った後も処理は続き、その結果は捨てる。
export async function withinFetchTimeout<R>(
  clock: Clock,
  connectivity: Connectivity,
  loading: Promise<R>,
): Promise<R | FetchFailure> {
  const raced = await withinTime(clock, loading, FETCH_TIMEOUT_MS);
  return raced === TIMED_OUT ? commFailure(connectivity.isOffline()) : raced;
}
