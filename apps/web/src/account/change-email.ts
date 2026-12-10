import {
  type AuthFailure,
  type ChangeEmailAuthenticator,
  failureOf,
} from "@/session";
import type { Clock, Connectivity } from "@/signals";
import {
  beginConfirmEmailChange,
  beginRequestEmailChange,
  beginResendEmailChangeCode,
  type ChangeEmailEvent,
  type ChangeEmailFlow,
  type CodeField,
} from "./change-email-flow";
import { type CooldownTick, tickResendCooldown } from "./email-otp";
import type { ScreenView } from "./screen-view";

export type ChangeEmailView = ScreenView<ChangeEmailFlow, ChangeEmailEvent>;

// 画面が呼ぶ操作。
export type ChangeEmail = {
  request(input: { email: string }, view: ChangeEmailView): Promise<void>;
  confirm(
    input: { codes: { readonly [F in CodeField]: string } },
    view: ChangeEmailView,
  ): Promise<void>;
  resend(view: ChangeEmailView): Promise<void>;
  // 再送の待ちを1秒進める出来事を、1秒後に1回送る予約。返す関数で取り消す。
  tickCooldown: CooldownTick;
};

type Dependencies = {
  authenticator: ChangeEmailAuthenticator;
  connectivity: Pick<Connectivity, "isOffline">;
};

export function createChangeEmail({
  authenticator,
  connectivity,
  clock,
}: Dependencies & {
  clock: Clock;
}): ChangeEmail {
  const dependencies = { authenticator, connectivity };
  return {
    request: (input, view) => request(dependencies, input, view),
    confirm: (input, view) => confirm(dependencies, input, view),
    resend: (view) => resend(dependencies, view),
    tickCooldown: tickResendCooldown(clock),
  };
}

// 各操作は、送信の直前にオフラインを1回読み(購読しない)、判定は集約が行う。
// 応答の後に状態を更新する。呼び出しは取り消さない。
async function request(
  { authenticator, connectivity }: Dependencies,
  input: { email: string },
  view: ChangeEmailView,
) {
  const offline = connectivity.isOffline();
  const started = view.begin((flow) =>
    beginRequestEmailChange(flow, { ...input, offline }),
  );
  if (!started) return;
  const result = await authenticator.requestEmailChange(started);
  view.dispatch(
    result.kind === "accepted"
      ? {
          type: "requested",
          currentEmail: result.currentEmail,
          newEmail: started.newEmail,
        }
      : { type: "failed", failure: result.failure },
  );
}

// 確認できていない欄を、変更前、変更後の順に1回ずつ確認する。
// 片方が失敗しても、もう一方も確認する。完了したら、以降は確認しない。
// 誤りまたは期限切れは、その欄の誤りとして、それ以外の失敗は最初の1つだけを、1つの事実にまとめる。
// 離れた後も、残りの確認は進める。
async function confirm(
  { authenticator, connectivity }: Dependencies,
  input: { codes: { readonly [F in CodeField]: string } },
  view: ChangeEmailView,
) {
  const offline = connectivity.isOffline();
  const started = view.begin((flow) =>
    beginConfirmEmailChange(flow, { ...input, offline }),
  );
  if (!started) return;
  const confirmed: CodeField[] = [];
  const expired: CodeField[] = [];
  let completed = false;
  let failure: AuthFailure | null = null;
  for (const { field, email, code } of started) {
    const result = await authenticator.confirmEmailChange({ email, code });
    if (result.kind !== "failed") confirmed.push(field);
    else if (result.failure.kind === "code_expired") expired.push(field);
    else failure ??= result.failure;
    if (result.kind === "completed") {
      completed = true;
      break;
    }
  }
  view.dispatch({ type: "confirmed", confirmed, expired, completed, failure });
}

// 成功でも失敗でも、トークンは消費し、チェックをやり直させる。
async function resend(
  { authenticator, connectivity }: Dependencies,
  view: ChangeEmailView,
) {
  const offline = connectivity.isOffline();
  const started = view.begin((flow) =>
    beginResendEmailChangeCode(flow, { offline }),
  );
  if (!started) return;
  const result = await authenticator.resendEmailChangeCode(started);
  const failure = failureOf(result);
  view.dispatch(failure ? { type: "refused", failure } : { type: "resent" });
  view.resetCheck();
}
