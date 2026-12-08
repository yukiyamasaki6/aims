"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FieldError } from "@/components/field-error";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/hooks/use-hydrated";
import type { GoogleSignIn } from "../application/google-sign-in";
import type { SignIn } from "../application/sign-in";
import { signInHref } from "../domain/auth-routes";
import { emailOtpReducer, initialEmailOtpFlow } from "../domain/email-otp-flow";
import { FlowOtpCodeStep } from "./flow-otp-code-step";
import { GoogleSignInSection } from "./google-sign-in-section";
import { OtpSendForm } from "./otp-send-form";
import { useAuthTexts } from "./use-auth-texts";
import { useCheckWait } from "./use-check-wait";
import { useResendCooldownTick } from "./use-code-entry";
import { useScreenView } from "./use-screen-view";

// サインインのフォーム。メール入力の段階(Googleの操作と、メールのコードの送付)と、コード入力の段階。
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

  if (flow.step === "code")
    return (
      <FlowOtpCodeStep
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
    );
  return (
    <>
      <GoogleSignInSection
        googleSignIn={googleSignIn}
        // 戻り先は、押した時点の遷移元を載せた/signin。戻った画面が、同じ遷移元へ進む。
        readReturn={() => {
          const from = readReturnTo();
          return { returnPath: signInHref(from), destination: from };
        }}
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
