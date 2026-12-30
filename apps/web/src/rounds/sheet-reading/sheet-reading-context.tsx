"use client";

import { createContext, type ReactNode, useContext, useEffect } from "react";
import type { SheetReading } from "./sheet-reading";

const SheetReadingContext = createContext<SheetReading | null>(null);

// 開始の画面へ、アプリで1つの写真の読み取りの能力を渡す。
// 認識の部品は、開始の画面を開く前に取り終えられるよう、アプリを開いたときに取得を求める(WebGPUを使えない端末と、通信量の節約が設定された端末では求めない)。
export function SheetReadingProvider({
  reading,
  children,
}: {
  reading: SheetReading;
  children: ReactNode;
}) {
  useEffect(() => {
    const connection = (
      navigator as unknown as { connection?: { saveData?: boolean } }
    ).connection;
    if (connection?.saveData) return;
    reading.requestPreparation().catch(() => {});
  }, [reading]);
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
