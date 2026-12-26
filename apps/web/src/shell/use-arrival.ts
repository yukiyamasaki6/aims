"use client";

import { useState, useSyncExternalStore } from "react";
import type { PageNavigation } from "./browser-page-navigation";

const NOTHING_ARRIVED = () => null;

// 今の画面のために準備された結果。届くまではnullで、サーバーの描画と水和でもnullにする。
// 一度受け取った値は、その部品がある間は保つ。次の移動で結果が替わってから画面が替わるまでに、元の本文が消えるのを防ぐため。`key`が替わる画面は、部品を作り直す。
export function useArrival<T>(
  navigation: Pick<PageNavigation, "arrival" | "watch">,
  key: string,
): T | null {
  const arrived = useSyncExternalStore(
    navigation.watch,
    () => navigation.arrival<T>(key),
    NOTHING_ARRIVED,
  );
  const [kept, setKept] = useState(() => arrived);
  if (kept !== null) return kept;
  if (arrived !== null) setKept(() => arrived);
  return arrived;
}
