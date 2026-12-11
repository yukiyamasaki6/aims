import type { AuthFailure, AuthFailureKind } from "@/session";
import {
  decrementResendCooldown,
  RESEND_COOLDOWN_SECONDS,
  validateAuthCode,
} from "./auth-code";
import {
  applyCheckedToken,
  applyCheckWaitReleased,
  type CheckEvent,
} from "./captcha-token";
import { validateEmail } from "./email-address";
import {
  beginCheckedOperation,
  beginOperation,
  type FieldErrors,
  type Start,
} from "./flow";

type Operation = "send" | "verify";

export type EmailOtpFlow = {
  readonly step: "email" | "code";
  readonly captchaToken: string | null;
  readonly pending: Operation | null;
  readonly awaitingCheck: boolean;
  readonly resendCooldown: number;
  readonly fieldErrors: FieldErrors<"email" | "captcha" | "code">;
  readonly error: AuthFailureKind | null;
  // コード欄の世代。送付(再送を含む)の受け付けで進み、画面が、欄を作り直して値を消すために使う。
  readonly generation: number;
};

export const initialEmailOtpFlow: EmailOtpFlow = {
  step: "email",
  captchaToken: null,
  pending: null,
  awaitingCheck: false,
  resendCooldown: 0,
  fieldErrors: {},
  error: null,
  generation: 0,
};

export function beginSendCode(
  flow: EmailOtpFlow,
  input: { email: string; offline: boolean },
): Start<EmailOtpFlow, { email: string; captchaToken: string }> {
  return beginCheckedOperation(flow, "send", input.offline, () => {
    const email = validateEmail(input.email);
    if (email) return { ok: false, fieldErrors: { email } };
    return { ok: true, request: { email: input.email } };
  });
}

export function beginVerifyCode(
  flow: EmailOtpFlow,
  input: { email: string; code: string; offline: boolean },
): Start<EmailOtpFlow, { email: string; code: string }> {
  return beginOperation(flow, "verify", input.offline, () => {
    const code = validateAuthCode(input.code);
    if (code) return { ok: false, fieldErrors: { code } };
    return { ok: true, request: { email: input.email, code: input.code } };
  });
}

export type EmailOtpEvent =
  | { type: "captchaChecked"; token: string | null }
  | CheckEvent
  | { type: "cooldownTicked" }
  | { type: "emailStepReturned" }
  | { type: "codeSent" }
  | { type: "failed"; failure: AuthFailure }
  | { type: "refused"; failure: AuthFailure };

export function emailOtpReducer(
  flow: EmailOtpFlow,
  event: EmailOtpEvent,
): EmailOtpFlow {
  switch (event.type) {
    case "captchaChecked":
      return applyCheckedToken(flow, event.token);
    case "checkWaitReleased":
      return applyCheckWaitReleased(flow, { pending: null });
    case "cooldownTicked":
      return {
        ...flow,
        resendCooldown: decrementResendCooldown(flow.resendCooldown),
      };
    case "emailStepReturned":
      return flow.pending !== null
        ? flow
        : {
            ...flow,
            step: "email",
            captchaToken: null,
            error: null,
            fieldErrors: {},
          };
    default:
      return settle(flow, event);
  }
}

type Settlement = Extract<
  EmailOtpEvent,
  { type: "codeSent" | "failed" | "refused" }
>;

function settle(flow: EmailOtpFlow, event: Settlement): EmailOtpFlow {
  switch (event.type) {
    case "codeSent":
      return {
        ...flow,
        step: "code",
        captchaToken: null,
        pending: null,
        resendCooldown: RESEND_COOLDOWN_SECONDS,
        generation: flow.generation + 1,
      };
    // コードの誤りと期限切れは、コード欄の直下に示す。
    case "failed":
      return event.failure.kind === "code_expired"
        ? { ...flow, pending: null, fieldErrors: { code: "expiredOrInvalid" } }
        : { ...flow, pending: null, error: event.failure.kind };
    case "refused":
      return {
        ...settle(flow, { type: "failed", failure: event.failure }),
        captchaToken: null,
      };
  }
}
