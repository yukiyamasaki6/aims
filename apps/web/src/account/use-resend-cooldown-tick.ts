import { useEffect } from "react";
import type { CooldownTick } from "./email-otp";

// 再送待機の残り秒数がある間、1秒ごとに進める(UIの副作用)。
export function useResendCooldownTick(
  resendCooldown: number,
  tick: CooldownTick,
  dispatch: Parameters<CooldownTick>[0],
) {
  useEffect(
    () => (resendCooldown === 0 ? undefined : tick(dispatch)),
    [resendCooldown, tick, dispatch],
  );
}
