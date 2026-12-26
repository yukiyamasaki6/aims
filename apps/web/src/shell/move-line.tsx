"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PageNavigation } from "./browser-page-navigation";

// 画面の一番上の、本文が確定していない間の待ちの線。装飾として描き、支援技術には伝えない。入口が1つ置く。
// 出すまでの0.5秒、伸び方、消え方はCSS(`globals.css`の`move-line`)が持ち、この部品は待っているか、終わりの動きの途中かだけを要素に書く。
// 待つ先が替わっても待ちが続く間は同じ形のままなので、数え直さない。0.5秒より前に終われば、終わりの動きをせずに戻す。
// prepares: 今の画面が準備を待つ画面か。静的な枠を、JSが動く前から待っている形にする。
export function MoveLine({
  navigation,
  prepares = false,
}: {
  navigation: Pick<PageNavigation, "waiting" | "watch">;
  prepares?: boolean;
}) {
  const waiting = useSyncExternalStore(
    navigation.watch,
    navigation.waiting,
    () => prepares,
  );
  const [state, setState] = useState<"idle" | "waiting" | "ending">(
    waiting ? "waiting" : "idle",
  );
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (waiting) {
      setState("waiting");
      return;
    }
    // 幅があれば、もう出ている。
    const shown = (bar.current?.getBoundingClientRect().width ?? 0) > 0;
    setState(shown ? "ending" : "idle");
  }, [waiting]);
  return (
    <div
      aria-hidden="true"
      data-testid="move-line"
      data-state={state}
      className="move-line pointer-events-none fixed inset-x-0 top-0 z-[100] h-[3px]"
    >
      <div
        ref={bar}
        className="h-full w-0 bg-primary"
        onAnimationEnd={(event) => {
          if (event.animationName === "move-line-fade") setState("idle");
        }}
      />
    </div>
  );
}
