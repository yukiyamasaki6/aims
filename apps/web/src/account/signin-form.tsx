"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { FieldError, Input, useHydrated } from "@/ui";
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

// サインインのフォーム。メール入力の段階(Googleの操作と、メールのコードの送付)と、コード入力の段階。
// readReturnTo: 開いた時点、押した時点と確認の時点で読む遷移元(検証していない値で、無ければnull)。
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
  // 開いた後に1回だけ、サインイン済みなら先へ送る。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いた後に1回だけ確かめる。
  useEffect(() => {
    void signIn.forwardSignedIn({ from: readReturnTo() }, view);
  }, []);

  if (flow.step === "code")
    return (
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
        onBack={() => view.dispatch({ type: "emailStepReturned" })}
      />
    );
  return (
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
    </>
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
