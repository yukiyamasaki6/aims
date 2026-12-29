import type { ReactNode } from "react";
import { ScreenFrame } from "@/shell";
import { BackLink, useRoundOrigin } from "../parts";

// ヘッダーの文字だけの操作の様式。背景と枠を持たず、ホバーの変化も持たない。
export const HEADER_TEXT_BUTTON_CLASS =
  "mx-1 inline-flex h-7 shrink-0 cursor-pointer select-none items-center whitespace-nowrap px-[7px] text-sm text-foreground";

// 本文が確定していない間・見つからない・表示中のどれでも同じ枠にし、確定していない間から表示への遷移でヘッダーを動かさない。
export function DetailFrame({
  switcher,
  actions,
  children,
}: {
  // 記録と分析を移るボタン。「戻る」の右に置く。近射と、本文が確定していない間・見つからない・オフライン・エラーでは無し。
  switcher?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const origin = useRoundOrigin();
  return (
    <ScreenFrame
      leading={
        <>
          <BackLink to={origin} />
          {switcher}
        </>
      }
      trailing={actions}
    >
      {children}
    </ScreenFrame>
  );
}
