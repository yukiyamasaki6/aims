"use client";

import { useEffect, useRef, useState } from "react";

// 画面の1つの操作の場所(ボタン、ダイアログ)の、通信が要る操作の処理中と失敗。
// 結果が出る前の同じ場所の操作は、重ねて送らない(連打しても送るのは1回)。実行中かの判定は同期で行うので、描画を待たずに続けて押されても重ならない。
// 画面を離れた後に届いた結果は、表示にも移動にも使わない。離れた後でも行う動き(サインアウトと退会の完了での移動)は、この扱いの外で、呼ぶ側が持つ。
export function useOperation<Pending, Failure>() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const gate = useRef({ running: false, left: false }).current;
  useEffect(
    () => () => {
      gate.left = true;
    },
    [gate],
  );

  // 送る前に`next`を処理中にして失敗を消し、結果から失敗を決める。`holds`が真の結果(画面を移る操作の成功)では、移るまで処理中のままにする。
  // 結果を返す。重ねて送らなかったとき、画面を離れた後は、状態を変えずにundefinedを返す。`send`が拒否すれば、重ねて送らない判定だけを解いて拒否を伝える。処理中は解かないので、`send`は失敗を拒否でなく結果で返す。
  async function run<R>(
    next: Pending,
    send: () => Promise<R>,
    failureOf: (result: R) => Failure | null,
    holds: (result: R) => boolean = () => false,
  ): Promise<R | undefined> {
    if (gate.left || gate.running) return undefined;
    gate.running = true;
    let result: R;
    try {
      setPending(next);
      setFailure(null);
      result = await send();
    } finally {
      gate.running = false;
    }
    if (gate.left) return undefined;
    setFailure(failureOf(result));
    if (!holds(result)) setPending(null);
    return result;
  }

  return { pending, failure, setFailure, run };
}
