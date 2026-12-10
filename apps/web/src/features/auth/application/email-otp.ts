import type { Clock } from "@/lib/clock/contract/clock";
import type { AuthFailure } from "../domain/auth-failure";
import type { CallResult } from "./call-result";
import type { ScreenView } from "./screen-view";

export type CodeVerification =
  | { kind: "verified" }
  | Extract<CallResult, { kind: "failed" }>;
export type EmailOtpAuthenticator = {
  sendCode(request: {
    email: string;
    captchaToken: string;
    shouldCreateUser: boolean;
  }): Promise<CallResult>;
  verifyCode(request: {
    email: string;
    code: string;
  }): Promise<CodeVerification>;
};

// 再送待機の1秒を進める計時を、画面の約束へ予約する。予約の取り消しを返す。
export type CooldownTick = (
  dispatch: (event: { type: "cooldownTicked" }) => void,
) => () => void;

export function tickResendCooldown(clock: Clock): CooldownTick {
  return (dispatch) =>
    clock.after(1000, () => dispatch({ type: "cooldownTicked" }));
}

// コードを送り、結果を反映してチェックをやり直す。
export async function deliverCode<Sent>(
  authenticator: Pick<EmailOtpAuthenticator, "sendCode">,
  view: Pick<
    ScreenView<unknown, Sent | { type: "refused"; failure: AuthFailure }>,
    "dispatch" | "resetCheck"
  >,
  request: { email: string; captchaToken: string; shouldCreateUser: boolean },
  sent: Sent,
): Promise<void> {
  const result = await authenticator.sendCode(request);
  view.dispatch(
    result.kind === "accepted"
      ? sent
      : { type: "refused", failure: result.failure },
  );
  view.resetCheck();
}
