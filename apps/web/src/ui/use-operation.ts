"use client";

import { useEffect, useState } from "react";

// 画面の1つの操作の場所(ボタン、ダイアログ)の、通信が要る操作の処理中と失敗。
// 処理中の間は、呼び出し側が操作の部品を押せなくする(`disabled`)。
export function useOperation<Pending, Failure>() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  // ページの外へ移る操作で保った処理中は、ブラウザの履歴の戻る(bfcache)で戻った画面に残るので、戻ったときに解く。
  useEffect(() => {
    const release = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null);
    };
    window.addEventListener("pageshow", release);
    return () => window.removeEventListener("pageshow", release);
  }, []);

  // 送る前に`next`を処理中にして失敗を消し、結果から失敗を決める。`holds`が真の結果(画面を移る操作の成功)では、移るまで処理中のままにする。
  // `send`が拒否すると処理中のままなので、失敗を拒否でなく結果で返す。
  async function run<R>(
    next: Pending,
    send: () => Promise<R>,
    failureOf: (result: R) => Failure | null,
    holds: (result: R) => boolean = () => false,
  ): Promise<R> {
    setPending(next);
    setFailure(null);
    const result = await send();
    setFailure(failureOf(result));
    if (!holds(result)) setPending(null);
    return result;
  }

  return { pending, failure, setFailure, run };
}
