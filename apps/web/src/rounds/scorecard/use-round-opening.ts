"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { RoundOpening } from "./opening";
import { useScorecardDeps } from "./scorecard-context";

// 画面の準備が始めた開く手順を引き継ぎ、画面の寿命の間だけ動かして、表示を購読する。
// 呼ぶ側はラウンドのIDごとに部品を作り直す(別のラウンドへ移ると、前の手順を止める)。
export function useRoundOpening(opening: RoundOpening) {
  const { navigation, whenOnline } = useScorecardDeps();
  useEffect(() => {
    opening.start();
    return opening.stop;
  }, [opening]);
  const view = useSyncExternalStore(opening.watch, opening.view);
  // 着いた後に読み込み中へ戻る間(作成の拒否の後の取り直しなど)は、本文が無いことを、待ちとして届ける。描画の前に届け、続いている待ちを途切れさせない。
  const loading = view.kind === "loading";
  useLayoutEffect(
    () => (loading ? navigation.wait() : undefined),
    [loading, navigation],
  );
  // オフラインを表示していて取り直していない間だけ、通信の復帰を待って取り直す。失敗の表示では、自動でやり直さない。
  const awaiting = view.kind === "offline" && !view.retrying;
  useEffect(
    () => (awaiting ? whenOnline(opening.retry) : undefined),
    [awaiting, whenOnline, opening],
  );
  return { view, retry: opening.retry };
}
