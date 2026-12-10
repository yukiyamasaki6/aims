"use client";

import { ScreenFrame } from "@/shell";
import { useHydrated } from "@/ui";

// ラウンドのホーム(サインインの後の既定の行き先)の仮の画面。段6でホームの画面に差し替える。
// 左のパネルと設定パネルの枠((main)のレイアウト)の中に描き、水和の後に目印(data-hydrated)を付ける(E2Eが操作の前に待つ)。
// 利用者に届く文言を持たない。
export function RoundsPlaceholderScreen() {
  const hydrated = useHydrated();
  return (
    <ScreenFrame>
      <main data-hydrated={hydrated} />
    </ScreenFrame>
  );
}
