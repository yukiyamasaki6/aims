import { redirectOf } from "@/auth-routes";
import type { EmailOtpAuthenticator } from "@/session";
import type { PageNavigation } from "@/shell";
import type { Clock, Connectivity } from "@/signals";
import {
  type CooldownTick,
  deliverCode,
  tickResendCooldown,
} from "./email-otp";
import {
  beginSendCode,
  beginVerifyCode,
  type EmailOtpEvent,
  type EmailOtpFlow,
} from "./email-otp-flow";
import type { ScreenView } from "./screen-view";

type SignInView = ScreenView<EmailOtpFlow, EmailOtpEvent>;

// メールの認証コードでのサインイン(新規登録を含む)。サインイン済みの利用者をサインイン画面から先へ送るのは、入口の描く前の判定である。
export type SignIn = {
  sendCode(input: { email: string }, view: SignInView): Promise<void>;
  verifyCode(
    input: { email: string; code: string },
    view: SignInView,
  ): Promise<void>;
  tickCooldown: CooldownTick;
};

// サインインできた。今もサインインの画面にいるときだけ、遷移元へ移す(入口の描く前の判定と同じ規則)。ほかの画面へ離れていれば、移さない。
export function moveOnSignedIn(
  pageNavigation: Pick<PageNavigation, "here" | "loadReplacing">,
) {
  const here = new URL(pageNavigation.here(), "http://localhost");
  const destination = redirectOf(here, true);
  if (destination !== null) pageNavigation.loadReplacing(destination);
}

export function createSignIn({
  authenticator,
  clock,
  connectivity,
  pageNavigation,
}: {
  authenticator: EmailOtpAuthenticator;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
  pageNavigation: Pick<PageNavigation, "here" | "loadReplacing">;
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
    async verifyCode(input, view) {
      const request = view.begin((flow) =>
        beginVerifyCode(flow, { ...input, offline: connectivity.isOffline() }),
      );
      if (!request) return;
      const result = await authenticator.verifyCode(request);
      if (result.kind === "failed")
        view.dispatch({ type: "failed", failure: result.failure });
      else moveOnSignedIn(pageNavigation);
    },
    tickCooldown: tickResendCooldown(clock),
  };
}
