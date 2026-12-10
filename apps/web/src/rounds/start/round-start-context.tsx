"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { RoundStart } from "./round-start";

const RoundStartContext = createContext<RoundStart | null>(null);

// 開始の画面へ、アプリで1つのラウンドの開始の手続きを渡す。
export function RoundStartProvider({
  start,
  children,
}: {
  start: RoundStart;
  children: ReactNode;
}) {
  return (
    <RoundStartContext.Provider value={start}>
      {children}
    </RoundStartContext.Provider>
  );
}

export function useRoundStart(): RoundStart {
  const start = useContext(RoundStartContext);
  if (!start) throw new Error("RoundStartProvider がありません。");
  return start;
}
