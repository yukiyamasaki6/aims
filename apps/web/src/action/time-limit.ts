import type { Clock } from "@/signals";

// 取得・操作の通信と、端末の保存の読み出しの待ちの上限。超えたら原因を断定せずに失敗として再試行できるようにする(遅れて届いた結果は捨てる)。
// 上限を設けるのは、navigator.onLineがtrueのまま通信できない場合、アクセストークンが期限切れだと
// 認証の読み取りの更新の再試行だけで約25秒(SDKの内部で、設定で変えられない)、通信が応答しないと数分止まるため。
// サインアウトの上限はセッションの単位が持つ。
export const FETCH_TIMEOUT_MS = 10_000;

// 時間切れを表す値。
export const TIMED_OUT: unique symbol = Symbol("timed-out");

// `limitMs`の間に`promise`が終わらなければTIMED_OUTを返す。終われば時計を取り消す。拒否はそのまま伝える。
// 打ち切った後も処理は続き、その結果は捨てる。
export function withTimeLimit<T>(
  clock: Clock,
  limitMs: number,
  promise: Promise<T>,
): Promise<T | typeof TIMED_OUT> {
  let cancel: (() => void) | undefined;
  const expired = new Promise<typeof TIMED_OUT>((resolve) => {
    cancel = clock.after(limitMs, () => resolve(TIMED_OUT));
  });
  return Promise.race([promise, expired]).finally(() => cancel?.());
}
