"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, type RefObject, useId, useState } from "react";
import { BACK_CONTROL_CLASS, BackIcon } from "@/components/back-control";
import { FieldError } from "@/components/field-error";
import { ScreenFrame } from "@/components/screen-frame";
import { BusyButton } from "@/components/ui/busy-button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/hooks/use-hydrated";
import type { ChangeEmail, ChangeEmailView } from "../application/change-email";
import { AUTH_CODE_LENGTH } from "../domain/auth-code";
import {
  type ChangeEmailFlow,
  type CodeField as CodeFieldName,
  changeEmailReducer,
  initialChangeEmailFlow,
} from "../domain/change-email-flow";
import { ResendSection } from "./otp-code-step";
import { SettingsBackButton } from "./settings-back-button";
import { Turnstile, type TurnstileReset } from "./turnstile";
import { useAuthTexts } from "./use-auth-texts";
import { useCheckWait } from "./use-check-wait";
import { useResendCooldownTick } from "./use-code-entry";
import { useScreenView } from "./use-screen-view";

// エラー文の要素のidの接頭辞(`${ID_PREFIX}-email-error`)。
const ID_PREFIX = "change-email";

// メールアドレス変更の画面。入力とコード確認の2段階で、完了では見出しと分類「アカウント」へ戻る操作と完了の文言だけを描き、画面に留まる。
// currentEmail: 現在のメールアドレス(入力の段階に示す。読めないときは空で、示さない)。
// onBack: 設定パネルの分類「アカウント」へ戻る。
export function ChangeEmailForm({
  changeEmail,
  currentEmail,
  siteKey,
  onBack,
}: {
  changeEmail: ChangeEmail;
  currentEmail: string;
  siteKey: string;
  onBack: () => void;
}) {
  const {
    state: flow,
    view,
    checkRef,
  } = useScreenView(changeEmailReducer, initialChangeEmailFlow);
  const t = useTranslations("auth");
  const { dispatch } = view;
  useResendCooldownTick(
    flow.resendCooldown,
    changeEmail.tickCooldown,
    dispatch,
  );
  const [email, setEmail] = useState("");
  // チェックを要するのは再送だけで、再開に入力は要らない。
  const { run, checkProps } = useCheckWait<null>({
    flow,
    dispatch,
    resume: () => void changeEmail.resend(view),
  });
  // 完了では、本文に完了の文言だけを描く。
  return (
    <ScreenFrame
      title={t("changeEmailTitle")}
      leading={<SettingsBackButton onBack={onBack} />}
    >
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-4 p-8">
          {flow.completed ? null : flow.step === "email" ? (
            <EmailStep
              changeEmail={changeEmail}
              currentEmail={currentEmail}
              flow={flow}
              view={view}
              email={email}
              onEmailChange={setEmail}
            />
          ) : (
            <CodeStep
              changeEmail={changeEmail}
              flow={flow}
              view={view}
              siteKey={siteKey}
              checkRef={checkRef}
              onResend={() => run(null)}
              checkProps={checkProps}
            />
          )}
          <ErrorText flow={flow} />
          {flow.completed && (
            <p role="status" className="text-center text-sm">
              {t("changeEmailDone")}
            </p>
          )}
        </main>
      </div>
    </ScreenFrame>
  );
}

// 画面の全体のエラー。失敗とチェックの失敗を、同じ段落に出す。
function ErrorText({ flow }: { flow: ChangeEmailFlow }) {
  const texts = useAuthTexts();
  const text = texts.screenError(flow.error, flow.fieldErrors.captcha);
  return text && <p className="text-center text-destructive text-sm">{text}</p>;
}

// コード確認の段階。2つの欄を1つのフォームで出し、確認できていない欄をまとめて確認する。
function CodeStep({
  changeEmail,
  flow,
  view,
  siteKey,
  checkRef,
  onResend,
  checkProps,
}: {
  changeEmail: ChangeEmail;
  flow: ChangeEmailFlow;
  view: ChangeEmailView;
  siteKey: string;
  checkRef: RefObject<TurnstileReset | undefined>;
  onResend: () => void;
  checkProps: ReturnType<typeof useCheckWait>["checkProps"];
}) {
  const t = useTranslations("auth");
  const busy = flow.pending !== null;
  return (
    <>
      <button
        type="button"
        onClick={() => view.dispatch({ type: "backed" })}
        disabled={busy}
        className={`${BACK_CONTROL_CLASS} self-start`}
      >
        <BackIcon />
        <span className="sr-only">{t("back")}</span>
      </button>
      <p className="text-center text-muted-foreground text-sm">
        {t("changeEmailCodeDescription")}
      </p>
      <CodeForm changeEmail={changeEmail} flow={flow} view={view} />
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
        pending={
          flow.pending === null
            ? null
            : flow.pending === "resend"
              ? "send"
              : "verify"
        }
        resendCooldown={flow.resendCooldown}
        onResend={onResend}
      />
    </>
  );
}

// 2つのコード欄と確認ボタン1つのフォーム。
// 値は制御せず、送信時に読む。欄は、要求と再送の受け付けごと(世代が進むごと)に作り直し、空にする。失敗では作り直さず、入力が保たれる。
// 確認できた欄は、入力を保ったまま編集できなくし、「確認済み」を添える(送信時に読まれない)。
function CodeForm({
  changeEmail,
  flow,
  view,
}: {
  changeEmail: ChangeEmail;
  flow: ChangeEmailFlow;
  view: ChangeEmailView;
}) {
  const t = useTranslations("auth");
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void changeEmail.confirm(
      {
        codes: {
          currentCode: String(data.get("currentCode") ?? ""),
          newCode: String(data.get("newCode") ?? ""),
        },
      },
      view,
    );
  }
  return (
    <form
      key={flow.generation}
      onSubmit={submit}
      noValidate
      className="flex w-full flex-col gap-3"
    >
      <CodeField
        field="currentCode"
        label={t("changeEmailCurrentCodeLabel", {
          email: flow.currentEmail ?? "",
        })}
        flow={flow}
      />
      <CodeField
        field="newCode"
        label={t("changeEmailNewCodeLabel", { email: flow.newEmail ?? "" })}
        flow={flow}
      />
      <BusyButton
        type="submit"
        busy={flow.pending !== null}
        spinner={flow.pending === "confirm"}
      >
        {t("otpVerify")}
      </BusyButton>
    </form>
  );
}

// 1つのコード欄。
function CodeField({
  field,
  label,
  flow,
}: {
  field: CodeFieldName;
  label: string;
  flow: ChangeEmailFlow;
}) {
  const t = useTranslations("auth");
  const texts = useAuthTexts();
  const inputId = useId();
  const confirmed = flow.confirmed[field];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <label
          htmlFor={inputId}
          className="min-w-0 flex-1 break-all text-sm font-medium"
        >
          {label}
        </label>
        {confirmed && (
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground text-sm">
            <Check className="size-4" aria-hidden="true" />
            {t("changeEmailCodeConfirmed")}
          </span>
        )}
      </div>
      <FieldError
        errorId={`${ID_PREFIX}-${field}-error`}
        error={texts.fieldError(field, flow.fieldErrors[field])}
      >
        {(aria) => (
          <Input
            id={inputId}
            type="text"
            inputMode="numeric"
            name={field}
            autoComplete="one-time-code"
            placeholder={t("otpCodePlaceholder")}
            className="text-center tracking-widest"
            maxLength={AUTH_CODE_LENGTH}
            disabled={confirmed}
            {...aria}
          />
        )}
      </FieldError>
    </div>
  );
}

function EmailStep({
  changeEmail,
  currentEmail,
  flow,
  view,
  email,
  onEmailChange,
}: {
  changeEmail: ChangeEmail;
  currentEmail: string;
  flow: ChangeEmailFlow;
  view: ChangeEmailView;
  email: string;
  onEmailChange: (value: string) => void;
}) {
  const t = useTranslations("auth");
  const texts = useAuthTexts();
  const hydrated = useHydrated();

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void changeEmail.request({ email }, view);
  }

  return (
    <>
      {currentEmail !== "" && (
        <p className="text-center text-muted-foreground text-sm">
          {t("changeEmailCurrent", { email: currentEmail })}
        </p>
      )}
      <form
        onSubmit={submit}
        noValidate
        data-hydrated={hydrated}
        className="flex w-full flex-col gap-3"
      >
        <FieldError
          errorId={`${ID_PREFIX}-email-error`}
          error={texts.fieldError("email", flow.fieldErrors.email)}
        >
          {(aria) => (
            <Input
              type="email"
              name="email"
              autoComplete="email"
              placeholder={t("changeEmailNewPlaceholder")}
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              {...aria}
            />
          )}
        </FieldError>
        <BusyButton type="submit" busy={flow.pending === "request"}>
          {t("otpSendCode")}
        </BusyButton>
      </form>
    </>
  );
}
