import type { ReactNode } from "react";
import { ScreenFrame } from "@/shell";
import { BackLink, useRoundOrigin } from "../parts";

// 本文が確定していない間・見つからない・表示中のどれでも同じ枠にし、確定していない間から表示への遷移でヘッダーを動かさない。
export function DetailFrame({
  switcher,
  actions,
  children,
}: {
  // 記録と分析の切り替え。「戻る」の右に置く。近射と、本文が確定していない間・見つからない・オフライン・エラーでは無し。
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
