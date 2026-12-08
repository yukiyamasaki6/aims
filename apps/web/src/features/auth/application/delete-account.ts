import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import type { AuthFailure } from "../domain/auth-failure";
import {
  beginDeleteCodeSend,
  beginDeleteCodeVerify,
  type DeleteAccountEvent,
  type DeleteAccountFlow,
} from "../domain/delete-account-flow";
import {
  type CooldownTick,
  deliverCode,
  type EmailOtpAuthenticator,
  tickResendCooldown,
} from "./email-otp";
import type { ScreenView } from "./screen-view";
import type { Session } from "./session";

export type CurrentAccountResult =
  | { kind: "current"; userId: string; email: string }
  | { kind: "failed"; failure: AuthFailure };
export type DeleteAccountAuthenticator = EmailOtpAuthenticator & {
  readCurrentAccount(): Promise<CurrentAccountResult>;
};
export type AccountDeletionResult =
  | { kind: "deleted" }
  | { kind: "sole-team-admin" }
  | { kind: "failed" };
export type AccountDeletion = {
  delete(expectedUserId: string): Promise<AccountDeletionResult>;
};
// 端末にある、指定した利用者の記録の消去。操作の列(records)は失敗しうる。ほかは同期で、保存領域が使える限り投げない。
type LocalRecordsErasure = {
  records(userId: string): Promise<void>;
  others: readonly ((userId: string) => void)[];
};
type View = ScreenView<DeleteAccountFlow, DeleteAccountEvent>;
export type DeleteAccount = {
  sendCode(view: View): Promise<void>;
  verifyCode(input: { code: string }, view: View): Promise<void>;
  tickCooldown: CooldownTick;
};
type Dependencies = {
  authenticator: DeleteAccountAuthenticator;
  account: AccountDeletion;
  erasure: LocalRecordsErasure;
  session: Pick<Session, "endDeleted">;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
};

function settle(view: View, event: DeleteAccountEvent) {
  view.dispatch(event);
  view.resetCheck();
}

function showFailure(view: View, failure: AuthFailure) {
  settle(view, { type: "failed", failure });
}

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
    showFailure(view, current.failure);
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
// 削除できたら、端末の記録を消し、セッションを終えてサインインへ移す。コード確認に成功した後の失敗は、意思確認へ戻す。
async function confirmAndDelete(
  { authenticator, account, erasure, session }: Dependencies,
  request: { userId: string; email: string; code: string },
  view: View,
) {
  const verified = await authenticator.verifyCode(request);
  if (verified.kind === "failed") {
    showFailure(view, verified.failure);
    return;
  }
  const result = await account.delete(request.userId);
  if (result.kind !== "deleted") {
    settle(view, {
      type: "returnedWithFailure",
      failure: result.kind === "sole-team-admin" ? "soleTeamAdmin" : "other",
    });
    return;
  }
  for (const erase of erasure.others) erase(request.userId);
  // 削除済みの利用者の記録は表示も送信もされないため、操作の列を消せなくても続ける。
  await erasure.records(request.userId).catch(() => {});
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
