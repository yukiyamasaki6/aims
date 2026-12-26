import type { ReactNode } from "react";
import { ScreenFrame } from "@/shell";
import { BackLink, useRoundOrigin } from "../parts";

// 本文が確定していない間・見つからない・表示中のどれでも同じ枠にし、確定していない間から表示への遷移でヘッダーを動かさない。
export function DetailFrame({
  title,
  actions,
  children,
}: {
  // ラウンド名の部品。本文が確定していない間・見つからない・オフライン・エラーでは無し。
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const origin = useRoundOrigin();
  return (
    <ScreenFrame
      leading={<BackLink origin={origin} />}
      title={title}
      trailing={actions}
    >
      {children}
    </ScreenFrame>
  );
}
