"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { History } from "./history";

const HistoryContext = createContext<History | null>(null);

// 履歴の画面へ、アプリで1つの履歴の手続き(取得、条件と表示の記憶、出力)を渡す。画面は、`rounds`の文脈(`RoundsProvider`)の内側にも置く。
export function HistoryProvider({
  history,
  children,
}: {
  history: History;
  children: ReactNode;
}) {
  return (
    <HistoryContext.Provider value={history}>
      {children}
    </HistoryContext.Provider>
  );
}

export function useHistory(): History {
  const history = useContext(HistoryContext);
  if (!history) throw new Error("HistoryProvider がありません。");
  return history;
}
