// メールの認証コードを送る手続き(サインイン、アカウント削除)が共有する、再送の待ちの計時とコードの送付。
import type { AuthFailure, EmailOtpAuthenticator } from "@/session";
import type { Clock } from "@/signals";
import type { ScreenView } from "./screen-view";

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
