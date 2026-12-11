"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useId } from "react";
import { BusyButton, FieldError, Input } from "@/ui";
import { AUTH_CODE_LENGTH } from "./auth-code";
import { BackButton } from "./back-button";
import type { EmailOtpFlow } from "./email-otp-flow";
import { Turnstile, type TurnstileReset } from "./turnstile";
import { useAuthTexts } from "./use-auth-texts";
import type { useCheckWait } from "./use-check-wait";

// 実行中の確認(verify)か、コードの送付(send。この段階では再送)。どちらかが実行中の間は、3つのボタンを無効にする。
type Pending = "verify" | "send" | null;

type OtpCodeStepProps = {
  email: string;
  // 画面の状態と約束(useScreenViewの結果のうち、この部品が使う部分)。
  screen: {
    state: Pick<
      EmailOtpFlow,
      "fieldErrors" | "pending" | "error" | "resendCooldown" | "generation"
    >;
    view: {
      dispatch(event: { type: "captchaChecked"; token: string | null }): void;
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
  // 本文の左上の「戻る」で、メール入力の段階へ戻す。渡されたとき(見出しに「戻る」の無いサインイン)だけ出す。
  onBack?: () => void;
};

// メール確認コードの流れの状態から、コード入力の段階を描く。
// コード欄は値を制御せず、送信時に読む。欄は、送付の受け付けごと(世代が進むごと)に作り直して空にする。失敗では作り直さず、入力が保たれる。
export function OtpCodeStep({
  email,
  screen: { state: flow, view, checkRef },
  siteKey,
  checkProps,
  verifyLabel,
  verifyVariant,
  onVerify,
  onResend,
  onBack,
}: OtpCodeStepProps) {
  const t = useTranslations("auth");
  const texts = useAuthTexts();
  const codeErrorId = useId();
  const error = texts.screenError(flow.error, flow.fieldErrors.captcha);
  return (
    <>
      {onBack && (
        <BackButton
          onBack={onBack}
          disabled={flow.pending !== null}
          className="self-start"
        />
      )}
      <p className="text-center text-muted-foreground text-sm">
        {t("otpDescription", { email })}
      </p>
      <form
        key={flow.generation}
        onSubmit={(e) => {
          e.preventDefault();
          onVerify(String(new FormData(e.currentTarget).get("code") ?? ""));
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
