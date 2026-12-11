import { destinationOf } from "@/auth-routes";
import type { Authenticator, EmailOtpAuthenticator } from "@/session";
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

// メールの認証コードでのサインイン(新規登録を含む)と、サインイン済みの利用者を先へ送ること。
// from: 確認の時点の遷移元(検証していない値で、無ければnull)。確認できたら、その画面へ移る。
export type SignIn = {
  // サインイン画面を開いた後に1回呼ぶ。端末のセッションがサインイン済みか、確かめられない(通信の失敗など)ときは、遷移元の画面へ移る。
  // 確かめられないときも移すのは、端末にセッションが残っていて、オフラインでも記録の画面へ入れるようにするためである。移った先の見張りは、確かめられないことでは戻さない。
  forwardSignedIn(
    input: { from: string | null },
    view: Pick<SignInView, "isMounted">,
  ): Promise<void>;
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
  authenticator: EmailOtpAuthenticator & Pick<Authenticator, "readSession">;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
  pageNavigation: Pick<PageNavigation, "loadReplacing">;
}): SignIn {
  return {
    async forwardSignedIn({ from }, view) {
      const { status } = await authenticator.readSession();
      // 画面を離れた後は、遷移しない。
      if (status === "unauthenticated" || !view.isMounted()) return;
      pageNavigation.loadReplacing(destinationOf(from));
    },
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
