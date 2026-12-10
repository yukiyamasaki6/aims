"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { Reference } from "./reference";

const ReferenceContext = createContext<Reference | null>(null);

// ラウンドの画面の集合へ、アプリで1つの的とプリセットの写しの持ち主を渡す。
export function ReferenceProvider({
  reference,
  children,
}: {
  reference: Reference;
  children: ReactNode;
}) {
  return (
    <ReferenceContext.Provider value={reference}>
      {children}
    </ReferenceContext.Provider>
  );
}

export function useReference(): Reference {
  const reference = useContext(ReferenceContext);
  if (!reference) throw new Error("ReferenceProvider がありません。");
  return reference;
}
