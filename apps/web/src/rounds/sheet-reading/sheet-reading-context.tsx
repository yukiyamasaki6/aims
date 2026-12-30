"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { SheetReading } from "./sheet-reading";

const SheetReadingContext = createContext<SheetReading | null>(null);

// 開始の画面へ、アプリで1つの写真の読み取りの能力を渡す。
export function SheetReadingProvider({
  reading,
  children,
}: {
  reading: SheetReading;
  children: ReactNode;
}) {
  return (
    <SheetReadingContext.Provider value={reading}>
      {children}
    </SheetReadingContext.Provider>
  );
}

export function useSheetReading(): SheetReading {
  const reading = useContext(SheetReadingContext);
  if (!reading) throw new Error("SheetReadingProvider がありません。");
  return reading;
}
