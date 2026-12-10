import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import { destinationOf } from "../domain/auth-routes";
import {
  beginSendCode,
  beginVerifyCode,
  type EmailOtpEvent,
  type EmailOtpFlow,
} from "../domain/email-otp-flow";
import {
  type CooldownTick,
  deliverCode,
  type EmailOtpAuthenticator,
  tickResendCooldown,
} from "./email-otp";
import type { ScreenView } from "./screen-view";

type SignInView = ScreenView<EmailOtpFlow, EmailOtpEvent>;

// メールの認証コードでのサインイン(新規登録を含む)。
// from: 確認の時点の遷移元(検証していない値で、無ければnull)。確認できたら、その画面へ移る。
export type SignIn = {
  sendCode(input: { email: string }, view: SignInView): Promise<void>;
  verifyCode(
    input: { email: string; code: string; from: string | null },
    view: SignInView,
  ): Promise<void>;
  tickCooldown: CooldownTick;
};

export function createSignIn({
  authenticator,
  clock,
  connectivity,
  pageNavigation,
}: {
  authenticator: EmailOtpAuthenticator;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
  pageNavigation: Pick<PageNavigation, "loadReplacing">;
}): SignIn {
  return {
    async sendCode(input, view) {
      const request = view.begin((flow) =>
        beginSendCode(flow, { ...input, offline: connectivity.isOffline() }),
      );
      if (!request) return;
      await deliverCode(
        authenticator,
        view,
        { ...request, shouldCreateUser: true },
        { type: "codeSent" },
      );
    },
    async verifyCode({ from, ...input }, view) {
      const request = view.begin((flow) =>
        beginVerifyCode(flow, { ...input, offline: connectivity.isOffline() }),
      );
      if (!request) return;
      const result = await authenticator.verifyCode(request);
      // 画面を離れた後は、遷移しない。
      if (!view.isMounted()) return;
      if (result.kind === "failed")
        view.dispatch({ type: "failed", failure: result.failure });
      else pageNavigation.loadReplacing(destinationOf(from));
    },
    tickCooldown: tickResendCooldown(clock),
  };
}
