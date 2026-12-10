import type { DeleteAccountAuthenticator, Session } from "@/session";
import type { Clock, Connectivity } from "@/signals";
import type { AccountDeletion } from "./account-database";
import {
  beginDeleteCodeSend,
  beginDeleteCodeVerify,
  type DeleteAccountEvent,
  type DeleteAccountFlow,
} from "./delete-account-flow";
import {
  type CooldownTick,
  deliverCode,
  tickResendCooldown,
} from "./email-otp";
import type { ScreenView } from "./screen-view";

type View = ScreenView<DeleteAccountFlow, DeleteAccountEvent>;
export type DeleteAccount = {
  sendCode(view: View): Promise<void>;
  verifyCode(input: { code: string }, view: View): Promise<void>;
  tickCooldown: CooldownTick;
};
type Dependencies = {
  authenticator: DeleteAccountAuthenticator;
  account: AccountDeletion;
  // 端末にある、指定した利用者の記録の消去。全ての記録を試み、拒否しない(持ち主は端末の保存で、入口が渡す)。
  eraseUser: (userId: string) => Promise<unknown>;
  session: Pick<Session, "endDeleted">;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
};

// 送付先は、送るたびに認証サービスから読む(再送では、最初の送付先と違っても今の利用者へ送る)。
async function sendCode(
  { authenticator, connectivity }: Dependencies,
  view: View,
) {
  const request = view.begin((flow) =>
    beginDeleteCodeSend(flow, connectivity.isOffline()),
  );
  if (!request) return;
  const current = await authenticator.readCurrentAccount();
  if (current.kind === "failed") {
    view.dispatch({ type: "failed", failure: current.failure });
    return;
  }
  await deliverCode(
    authenticator,
    view,
    {
      email: current.email,
      captchaToken: request.captchaToken,
      shouldCreateUser: false,
    },
    { type: "codeSentTo", userId: current.userId, email: current.email },
  );
}

// コードを確かめてから削除する。送付の後に利用者が替わっていれば、削除の呼び出しの照合(`expectedUserId`)が拒否する。
// 削除の成功を知ったときだけ、端末の記録を消し、セッションを終えてサインインへ移す。コード確認に成功した後の失敗(拒否、通信の失敗、結果不明)は、意思確認へ戻し、端末の記録は消さない。
// 削除済みの利用者の記録は表示も送信もされないため、消去の成否によらず、セッションを終える。
async function confirmAndDelete(
  { authenticator, account, eraseUser, session }: Dependencies,
  request: { userId: string; email: string; code: string },
  view: View,
) {
  const verified = await authenticator.verifyCode(request);
  if (verified.kind === "failed") {
    view.dispatch({ type: "failed", failure: verified.failure });
    return;
  }
  const result = await account.delete(request.userId);
  if (result.kind !== "deleted") {
    view.dispatch({
      type: "returnedWithFailure",
      failure: result.kind === "sole-team-admin" ? "soleTeamAdmin" : "other",
    });
    return;
  }
  await eraseUser(request.userId);
  await session.endDeleted();
}

export function createDeleteAccount(dependencies: Dependencies): DeleteAccount {
  const { connectivity, clock } = dependencies;
  return {
    sendCode: (view) => sendCode(dependencies, view),
    async verifyCode(input, view) {
      const request = view.begin((flow) =>
        beginDeleteCodeVerify(flow, {
          ...input,
          offline: connectivity.isOffline(),
        }),
      );
      if (request) await confirmAndDelete(dependencies, request, view);
    },
    tickCooldown: tickResendCooldown(clock),
  };
}
