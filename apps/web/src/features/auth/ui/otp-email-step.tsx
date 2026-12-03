"use client";

import { useTranslations } from "next-intl";
import type { FormEvent, ReactNode, RefObject } from "react";
import { FieldError } from "@/components/field-error";
import { Input } from "@/components/ui/input";
import { OtpSendForm } from "./otp-send-form";
import type { TurnstileReset } from "./turnstile";

type OtpEmailStepProps = {
  // エラー文の要素のidの接頭辞(`${idPrefix}-email-error`)。
  idPrefix: string;
  email: string;
  onEmailChange: (value: string) => void;
  emailError: string | undefined;
  submitting: boolean;
  resendCooldown: number;
  resendError: string | undefined;
  error: string | null;
  hydrated: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  siteKey: string;
  checkRef: RefObject<TurnstileReset | undefined>;
  onCheck: (token: string | null) => void;
  onFailed: () => void;
  waiting: boolean;
  // フォームの上に差し込む部品(サインインのGoogleの操作)。
  leading?: ReactNode;
};

export function OtpEmailStep({
  idPrefix,
  email,
  onEmailChange,
  emailError,
  submitting,
  resendCooldown,
  resendError,
  error,
  hydrated,
  onSubmit,
  siteKey,
  checkRef,
  onCheck,
  onFailed,
  waiting,
  leading,
}: OtpEmailStepProps) {
  const t = useTranslations("auth");
  return (
    <>
      {leading}
      <OtpSendForm
        onSubmit={onSubmit}
        hydrated={hydrated}
        siteKey={siteKey}
        checkRef={checkRef}
        onCheck={onCheck}
        onFailed={onFailed}
        waiting={waiting}
        submitting={submitting}
        label={t("emailContinue")}
        variant="default"
        resendCooldown={resendCooldown}
        resendError={resendError}
        error={error}
      >
        <FieldError errorId={`${idPrefix}-email-error`} error={emailError}>
          {(aria) => (
            <Input
              type="email"
              name="email"
              autoComplete="email"
              placeholder={t("emailPlaceholder")}
              readOnly={submitting}
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              {...aria}
            />
          )}
        </FieldError>
      </OtpSendForm>
    </>
  );
}
