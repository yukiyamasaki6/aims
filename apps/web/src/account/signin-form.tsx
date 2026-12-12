"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { PRIVACY_PATH, TERMS_PATH } from "@/routes";
import { FieldError, Input, useHydrated } from "@/ui";
import { BackButton } from "./back-button";
import { emailOtpReducer, initialEmailOtpFlow } from "./email-otp-flow";
import type { GoogleSignIn } from "./google-sign-in";
import { GoogleSignInSection } from "./google-sign-in-section";
import { OtpCodeStep } from "./otp-code-step";
import { OtpSendForm } from "./otp-send-form";
import type { SignIn } from "./sign-in";
import { useAuthTexts } from "./use-auth-texts";
import { useCheckWait } from "./use-check-wait";
import { useResendCooldownTick } from "./use-resend-cooldown-tick";
import { useScreenView } from "./use-screen-view";

// サインインのフォーム。メール入力の段階(Googleの操作と、メールのコードの送付と、同意の文)と、コード入力の段階(先頭の行の左端に「戻る」)。
// readReturnTo: 押した時点と確認の時点で読む遷移元(検証していない値で、無ければnull)。
export function SignInForm({
  signIn,
  googleSignIn,
  siteKey,
  readReturnTo,
}: {
  signIn: SignIn;
  googleSignIn: GoogleSignIn;
  siteKey: string;
  readReturnTo: () => string | null;
}) {
  const screen = useSignInScreen();
  const { state: flow, view } = screen;
  const [email, setEmail] = useState("");
  const { run, checkProps } = useCheckWait({
    flow,
    dispatch: view.dispatch,
    resume: (input: { email: string }) => void signIn.sendCode(input, view),
  });
  useResendCooldownTick(
    flow.resendCooldown,
    signIn.tickCooldown,
    view.dispatch,
  );
  const t = useTranslations("auth");

  return (
    <>
      {flow.step === "code" && (
        <div className="flex w-full">
          <BackButton
            onBack={() => view.dispatch({ type: "emailStepReturned" })}
            disabled={flow.pending !== null}
          />
        </div>
      )}
      {flow.step === "code" ? (
        <OtpCodeStep
          email={email}
          screen={screen}
          siteKey={siteKey}
          checkProps={checkProps}
          verifyLabel={t("otpVerify")}
          verifyVariant="default"
          onVerify={(code) =>
            void signIn.verifyCode({ email, code, from: readReturnTo() }, view)
          }
          onResend={() => run({ email })}
        />
      ) : (
        <>
          <GoogleSignInSection
            googleSignIn={googleSignIn}
            readReturnTo={readReturnTo}
          />
          <EmailStep
            screen={screen}
            email={email}
            onEmailChange={setEmail}
            siteKey={siteKey}
            checkProps={checkProps}
            onSubmit={() => run({ email })}
          />
          <SignInConsent />
        </>
      )}
    </>
  );
}

const CONSENT_LINK_STYLE = "underline underline-offset-2";

// 利用規約とプライバシーポリシーへの同意の文。Googleとメールのどちらの開始の操作とも同じ画面に、コードを送る前に示す。両文書は別のタブで開き、入力中のサインインの画面を残す。
function SignInConsent() {
  const t = useTranslations("auth");
  return (
    <p className="w-full text-center text-sm text-muted-foreground">
      {t.rich("signInConsent", {
        terms: (chunks) => (
          <Link
            href={TERMS_PATH}
            target="_blank"
            rel="noopener noreferrer"
            className={CONSENT_LINK_STYLE}
          >
            {chunks}
          </Link>
        ),
        privacy: (chunks) => (
          <Link
            href={PRIVACY_PATH}
            target="_blank"
            rel="noopener noreferrer"
            className={CONSENT_LINK_STYLE}
          >
            {chunks}
          </Link>
        ),
      })}
    </p>
  );
}

// メール入力の段階の、コードの送付のフォーム。
function EmailStep({
  screen: { state: flow, view, checkRef },
  email,
  onEmailChange,
  siteKey,
  checkProps,
  onSubmit,
}: {
  screen: ReturnType<typeof useSignInScreen>;
  email: string;
  onEmailChange: (value: string) => void;
  siteKey: string;
  checkProps: ReturnType<typeof useCheckWait>["checkProps"];
  onSubmit: () => void;
}) {
  const emailErrorId = useId();
  const hydrated = useHydrated();
  const texts = useAuthTexts();
  const t = useTranslations("auth");
  const submitting = flow.pending !== null;
  return (
    <OtpSendForm
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      hydrated={hydrated}
      siteKey={siteKey}
      checkRef={checkRef}
      onCheck={(token) => view.dispatch({ type: "captchaChecked", token })}
      {...checkProps}
      submitting={submitting}
      label={t("emailContinue")}
      variant="default"
      resendCooldown={flow.resendCooldown}
      error={texts.screenError(flow.error, flow.fieldErrors.captcha)}
    >
      <FieldError
        errorId={emailErrorId}
        error={texts.fieldError("email", flow.fieldErrors.email)}
      >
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
  );
}

function useSignInScreen() {
  return useScreenView(emailOtpReducer, initialEmailOtpFlow);
}
