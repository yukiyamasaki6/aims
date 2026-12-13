"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRoundRecords } from "../ledger";
import { useReference } from "../reference";
import { createRoundOpening, type OpeningView } from "./opening";
import { useScorecardDeps } from "./scorecard-context";

const LOADING: OpeningView = { kind: "loading" };

// ラウンド1つの開く手順を、画面の寿命の間だけ動かし、表示を購読する。サーバーの描画と水和は読み込み中で描く。
// 呼ぶ側はラウンドのIDごとに部品を作り直す(別のラウンドへ移ると、前の手順を捨てる)。
export function useRoundOpening(roundId: string) {
  const records = useRoundRecords();
  const { targetFaces } = useReference();
  const { whenOnline } = useScorecardDeps();
  const [opening] = useState(() =>
    createRoundOpening(roundId, {
      records,
      fetchTargetFaces: targetFaces.fetch,
    }),
  );
  useEffect(() => {
    opening.start();
    return opening.stop;
  }, [opening]);
  const view = useSyncExternalStore(opening.watch, opening.view, () => LOADING);
  // オフラインの表示の間だけ、通信の復帰を待って取り直す。失敗の表示では、自動でやり直さない。
  const offline = view.kind === "offline";
  useEffect(
    () => (offline ? whenOnline(opening.retry) : undefined),
    [offline, whenOnline, opening],
  );
  return { view, retry: opening.retry };
}
