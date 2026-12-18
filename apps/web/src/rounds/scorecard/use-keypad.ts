"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Distance } from "../rules";
import type { Pointer } from "./pointer";
import { scrollPointerIntoView } from "./scroll-to-pointer";

// テンキーの高さは、中身のキー数が距離の的ごとに変わるため実測する。この値は、最初の計測までの暫定値。
const KEYPAD_HEIGHT_FALLBACK = 220;
// 縦向きのテンキーの上端の線の太さ。実測の高さ(内容の矩形)に含まれず、スクロール領域の下端に重なる。
const KEYPAD_TOP_BORDER = 2;

// 横向きではテンキーを本文の隣の側パネルに、縦向きでは下端のシートに出す。どちらか一方だけを描くため、向きを読む。
function useIsLandscape() {
  const [isLandscape, setIsLandscape] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(orientation: landscape)");
    const update = () => setIsLandscape(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  return isLandscape;
}

// 格納の動きの間もテンキーの中身(点数のキー)を出し続けるよう、何も指さなくなった後も、直近に指していた距離を保つ。
function useLastDistance(pointed: Distance | undefined) {
  const last = useRef<Distance | null>(pointed ?? null);
  if (pointed) last.current = pointed;
  return pointed ?? last.current;
}

function useKeypadHeight() {
  const [keypadHeight, setKeypadHeight] = useState(KEYPAD_HEIGHT_FALLBACK);
  // 片付けの関数を返す参照の関数は、外れるときにnullで呼ばれず、片付けの関数が呼ばれる。
  const setKeypadNode = useCallback((el: HTMLDivElement) => {
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setKeypadHeight(entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { keypadHeight, setKeypadNode };
}

// テンキーの開閉、高さ、向き、入力のしかた(的入力かテンキー入力か)と、指しているマスの行へのスクロール。
// 入力のしかたは詳細の画面の中だけで持ち、保存しない。テンキーを閉じて開き直しても保ち、詳細を開き直すとテンキー入力に戻る。
// 指しているマスの有無が、そのままテンキーの開閉である。
// 行へスクロールするのは、利用者の操作で指すマスを決めたとき(`moves`が増えたとき。開いたときを含む)と、スクロール領域の大きさが変わったとき(向き、窓、テンキーの高さ)だけである。
// 他の端末の変化で内容が変わっても、内容が伸びても、利用者がスクロールした位置を戻さない。
export function useKeypad({
  pointer,
  moves,
  distances,
}: {
  pointer: Pointer;
  moves: number;
  distances: readonly Distance[];
}) {
  const keypadOpen = pointer !== null;
  const { keypadHeight, setKeypadNode } = useKeypadHeight();
  const isLandscape = useIsLandscape();
  const [targetInput, setTargetInput] = useState(false);
  const keypadDistance = useLastDistance(
    pointer ? distances.find((d) => d.id === pointer.distanceId) : undefined,
  );
  // 呼ぶ時点の最新の指すマスと向きを参照から読む(描画のたびに作り直される値を、効果の依存にしない)。
  const latest = useRef({ pointer, isLandscape });
  latest.current = { pointer, isLandscape };
  const follow = useCallback(() => {
    const { pointer: current, isLandscape: landscape } = latest.current;
    if (!current) return;
    scrollPointerIntoView(
      document,
      current.distanceId,
      current.endNumber,
      landscape ? 0 : KEYPAD_TOP_BORDER,
    );
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 利用者の操作で指すマスを決めた回数だけを契機にする
  useEffect(follow, [moves]);
  const observeContainer = useCallback(
    (element: HTMLElement) => {
      const observer = new ResizeObserver(follow);
      observer.observe(element);
      return () => observer.disconnect();
    },
    [follow],
  );
  return {
    keypadOpen,
    keypadHeight,
    setKeypadNode,
    isLandscape,
    keypadDistance,
    observeContainer,
    targetInput,
    toggleTargetInput: () => setTargetInput((current) => !current),
  };
}

export type KeypadLayout = ReturnType<typeof useKeypad>;
