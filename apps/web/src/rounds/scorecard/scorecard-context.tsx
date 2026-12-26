"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { WhenOnline } from "@/action";
import type { PageNavigation } from "@/shell";

// 詳細の画面が、ラウンドの記録の能力の生成物のほかに受け取る土台。
export type ScorecardDeps = {
  // 完了・削除・外れた後の移動と、自分のURLの書き直し、画面の準備の結果の受け取り、着いた後の待ちの届け。ページを読み込み直さずに移る。
  navigation: Pick<
    PageNavigation,
    "begin" | "go" | "replace" | "rewrite" | "arrival" | "watch" | "wait"
  >;
  // オフラインの表示の間の、通信の復帰の待ち。
  whenOnline: WhenOnline;
};

const ScorecardContext = createContext<ScorecardDeps | null>(null);

// 詳細の画面へ、アプリで1つの土台を渡す。
export function ScorecardProvider({
  deps,
  children,
}: {
  deps: ScorecardDeps;
  children: ReactNode;
}) {
  return (
    <ScorecardContext.Provider value={deps}>
      {children}
    </ScorecardContext.Provider>
  );
}

export function useScorecardDeps(): ScorecardDeps {
  const deps = useContext(ScorecardContext);
  if (!deps) throw new Error("ScorecardProvider がありません。");
  return deps;
}
