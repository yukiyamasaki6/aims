"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { KeypadTopRow } from "./keypad-top-row";

// レフトパネル（src/features/navigation/ui/left-panel.tsx）と同じ器（常設パネル
// 化・開閉アニメーション）を左右反転して踏襲した、横向き専用の側パネル。
// 縦向きのボトムシートは呼び出し側（scorecard-client.tsx）が<main>に
// 内蔵する別実装で、この横向き/縦向きの出し分け自体もCSSではなくJSの
// isLandscapeで行っている（このコンポーネントは横向きの時しかマウント
// されない。マウント中は閉じていても描画する）ため、ここにモバイル向けの分岐は一切持たない。
// レフトパネルとの違いは、閉じた際にレフトパネルのアイコン帯（md:w-14）の
// ような常設の再表示導線を持たず、幅0で完全に見えなくなる点（再表示は
// 玉と空白を押す側の責務）。
export function KeypadPanel({
  open,
  onNodeChange,
  onClose,
  shooterSelect,
  children,
}: {
  open: boolean;
  onNodeChange: (el: HTMLDivElement | null) => void;
  onClose: () => void;
  // 閉じるボタンの左に置く射手の選択欄。
  shooterSelect?: ReactNode;
  children?: ReactNode;
}) {
  const t = useTranslations("rounds");
  return (
    <div
      ref={onNodeChange}
      data-testid="keypad-panel"
      aria-hidden={!open}
      className={cn(
        // スコア領域（flex-1）とのおおよそ3:2の比率になるよう、固定pxでは
        // なく画面幅に対する割合（40%）で幅を決める。<main>が自身の
        // overflow-y-autoで内部スクロールするため、この行自体は画面の
        // 高さを超えて伸びることがなく、この要素は常に画面内に留まる。
        "z-30 h-full shrink-0 overflow-hidden bg-card text-card-foreground transition-[width,visibility]",
        // 閉じたパネルは幅0で不可視のまま残り、操作もTabの移動の対象にもならない。
        open ? "w-2/5 border-l" : "invisible w-0",
      )}
    >
      {/* 中身は開いたときの外枠(w-2/5、左の線1px)と同じ幅(40cqw-1px、親の@container基準)に固定し、右端に寄せて外枠で切り取る。 */}
      <div className="ml-auto flex h-full w-[calc(40cqw-1px)] shrink-0 flex-col">
        {/* 選択欄と閉じるボタンの行と、テンキー本体を、まとめてパネル中央に置く。スマホでは下部固定と体感距離が
            大差なく、PCではマウス操作に指の届きやすさは関係しない上、
            縦長パネルの上半分が常に空白になる下部固定より見た目のバランスが良い。
            高さが足りないときは上端から並べてスクロールできるように、余白(my-auto)で中央に置く。 */}
        <div className="flex flex-1 flex-col overflow-y-auto p-4">
          <div className="my-auto flex flex-col gap-2">
            <KeypadTopRow
              shooterSelect={shooterSelect}
              closeTestId="keypad-panel-close"
              closeLabel={t("keypadPanelClose")}
              onClose={onClose}
              closeIcon={<X className="size-5" />}
            />
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
