"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useId } from "react";
import { BACK_CONTROL_CLASS, BackIcon } from "@/shell";
import { BusyButton, FieldError, Input } from "@/ui";
import { AUTH_CODE_LENGTH } from "./auth-code";
import type { EmailOtpFlow } from "./email-otp-flow";
import { Turnstile, type TurnstileReset } from "./turnstile";
import { useAuthTexts } from "./use-auth-texts";
import type { useCheckWait } from "./use-check-wait";
import { useCodeInput } from "./use-code-entry";

// 実行中の確認(verify)か、コードの送付(send。この段階では再送)。どちらかが実行中の間は、3つのボタンを無効にする。
type Pending = "verify" | "send" | null;

type OtpCodeStepProps = {
  email: string;
  // 画面の状態と約束(useScreenViewの結果のうち、この部品が使う部分)。
  screen: {
    state: Pick<
      EmailOtpFlow,
      "fieldErrors" | "pending" | "error" | "resendCooldown"
    >;
    view: {
      dispatch(
        event:
          | { type: "captchaChecked"; token: string | null }
          | { type: "emailStepReturned" },
      ): void;
    };
    checkRef: RefObject<TurnstileReset | undefined>;
  };
  siteKey: string;
  checkProps: ReturnType<typeof useCheckWait>["checkProps"];
  // 確認ボタンの文言と見た目。
  verifyLabel: string;
  verifyVariant: "default" | "destructive";
  onVerify: (code: string) => void;
  onResend: () => void;
};

// メール確認コードの流れの状態から、コード入力の段階を描く。コードの入力値は、この部品が持つ。
export function OtpCodeStep({
  email,
  screen: { state: flow, view, checkRef },
  siteKey,
  checkProps,
  verifyLabel,
  verifyVariant,
  onVerify,
  onResend,
}: OtpCodeStepProps) {
  const t = useTranslations("auth");
  const texts = useAuthTexts();
  const codeErrorId = useId();
  const [code, setCode] = useCodeInput(flow.resendCooldown);
  const error = texts.screenError(flow.error, flow.fieldErrors.captcha);
  return (
    <>
      <button
        type="button"
        onClick={() => view.dispatch({ type: "emailStepReturned" })}
        disabled={flow.pending !== null}
        className={`${BACK_CONTROL_CLASS} self-start`}
      >
        <BackIcon />
        <span className="sr-only">{t("back")}</span>
      </button>
      <p className="text-center text-muted-foreground text-sm">
        {t("otpDescription", { email })}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onVerify(code);
        }}
        noValidate
        className="flex w-full flex-col gap-3"
      >
        <FieldError
          errorId={codeErrorId}
          error={texts.fieldError("code", flow.fieldErrors.code)}
        >
          {(aria) => (
            <Input
              type="text"
              inputMode="numeric"
              name="code"
              autoComplete="one-time-code"
              placeholder={t("otpCodePlaceholder")}
              className="text-center tracking-widest"
              maxLength={AUTH_CODE_LENGTH}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              {...aria}
            />
          )}
        </FieldError>
        <BusyButton
          type="submit"
          variant={verifyVariant}
          busy={flow.pending !== null}
          spinner={flow.pending === "verify"}
        >
          {verifyLabel}
        </BusyButton>
      </form>
      {error && <p className="text-center text-destructive text-sm">{error}</p>}
      <p className="text-center text-muted-foreground text-sm">
        {t("otpSpamNote")}
      </p>
      <Turnstile
        siteKey={siteKey}
        ref={checkRef}
        onVerify={(token) => view.dispatch({ type: "captchaChecked", token })}
        {...checkProps}
      />
      <ResendSection
        pending={flow.pending}
        resendCooldown={flow.resendCooldown}
        onResend={onResend}
      />
    </>
  );
}

// 再送の操作。再送の待ちの間は押せなくし、残りの秒数を示す(スピナーは出さない)。
export function ResendSection({
  pending,
  resendCooldown,
  onResend,
}: {
  pending: Pending;
  resendCooldown: number;
  onResend: () => void;
}) {
  const t = useTranslations("auth");
  return (
    <BusyButton
      type="button"
      variant="outline"
      className="w-full"
      busy={pending !== null || resendCooldown > 0}
      spinner={pending === "send"}
      onClick={onResend}
    >
      {resendCooldown > 0
        ? t("otpResendWait", { seconds: String(resendCooldown) })
        : t("otpResend")}
    </BusyButton>
  );
}
