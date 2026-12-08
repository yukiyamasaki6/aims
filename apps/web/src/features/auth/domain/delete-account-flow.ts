import { validateAuthCode } from "./auth-code";
import {
  type EmailOtpEvent,
  type EmailOtpFlow,
  emailOtpReducer,
  initialEmailOtpFlow,
} from "./email-otp-flow";
import { beginCheckedOperation, beginOperation, type Start } from "./flow";

// 共通のメール確認コードの流れに、送付先の利用者を加えたもの。段階は、意思確認(email)とコード入力(code)。
export type DeleteAccountFlow = EmailOtpFlow & {
  readonly userId: string | null;
  readonly email: string;
};
export const initialDeleteAccountFlow: DeleteAccountFlow = {
  ...initialEmailOtpFlow,
  userId: null,
  email: "",
};
// codeSent: 送付先の利用者を伴う`codeSentTo`で置き換える。
// returnedWithFailure: コード確認に成功した後の失敗で、意思確認へ戻る。`failure`は、管理者が自分1人のチームによる拒否か、それ以外。
export type DeleteAccountEvent =
  | Exclude<EmailOtpEvent, { type: "codeSent" }>
  | { type: "codeSentTo"; userId: string; email: string }
  | { type: "returnedWithFailure"; failure: "soleTeamAdmin" | "other" };

// 送付先は手続きが認証サービスから読む。known: 初回は送付先が未確定でnull。再送では、最初の送付先。
export function beginDeleteCodeSend(
  flow: DeleteAccountFlow,
  offline: boolean,
): Start<
  DeleteAccountFlow,
  {
    captchaToken: string;
    known: { userId: string; email: string } | null;
  }
> {
  return beginCheckedOperation(flow, "send", offline, () => ({
    ok: true,
    request: {
      known:
        flow.userId === null
          ? null
          : { userId: flow.userId, email: flow.email },
    },
  }));
}

export function beginDeleteCodeVerify(
  flow: DeleteAccountFlow,
  input: { code: string; offline: boolean },
): Start<DeleteAccountFlow, { userId: string; email: string; code: string }> {
  const { userId, email } = flow;
  if (!userId) return { state: flow, request: null };
  return beginOperation(flow, "verify", input.offline, () => {
    const code = validateAuthCode(input.code);
    if (code) return { ok: false, fieldErrors: { code } };
    return { ok: true, request: { userId, email, code: input.code } };
  });
}

export function deleteAccountReducer(
  flow: DeleteAccountFlow,
  event: DeleteAccountEvent,
): DeleteAccountFlow {
  switch (event.type) {
    case "returnedWithFailure":
      return {
        ...flow,
        ...emailOtpReducer(
          { ...flow, pending: null },
          { type: "emailStepReturned" },
        ),
        error: event.failure,
      };
    case "codeSentTo":
      return {
        ...flow,
        ...emailOtpReducer(flow, { type: "codeSent" }),
        userId: event.userId,
        email: event.email,
      };
    default:
      return { ...flow, ...emailOtpReducer(flow, event) };
  }
}
