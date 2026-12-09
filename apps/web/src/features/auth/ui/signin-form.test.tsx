import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import type { CallResult } from "../application/call-result";
import type { CodeVerification } from "../application/email-otp";
import { createGoogleSignIn } from "../application/google-sign-in";
import { createFakeGoogleSignInAuthenticator } from "../application/google-sign-in-test-helpers";
import { createSignIn } from "../application/sign-in";
import { signInHref } from "../domain/auth-routes";
import { SignInForm } from "./signin-form";

const authText = translatorFor("auth");

const accepted: CallResult = { kind: "accepted" };

const widget = vi.hoisted(() => ({
  onVerify: undefined as ((token: string | null) => void) | undefined,
}));

// セキュリティチェックは外部のウィジェットのため、トークンを発行できる代役に差し替える。
vi.mock("./turnstile", () => ({
  Turnstile: forwardRef<unknown, { onVerify: (token: string | null) => void }>(
    function TurnstileStub({ onVerify }, ref) {
      widget.onVerify = onVerify;
      useImperativeHandle(ref, () => ({ reset: () => {} }));
      return null;
    },
  ),
}));

const FROM = "/rounds/history#settings/account";

function setup(options: { search?: string; offline?: boolean } = {}) {
  const authenticator = {
    sendCode: vi.fn(async (): Promise<CallResult> => accepted),
    verifyCode: vi.fn(
      async (): Promise<CodeVerification> => ({ kind: "verified" }),
    ),
  };
  const googleAuthenticator = createFakeGoogleSignInAuthenticator();
  const { pageNavigation, loadReplacing } = createFakePageNavigation();
  const clock = createManualClock();
  // 画面は、今のURLのクエリをGoogleの戻りとして読む。
  window.history.replaceState(null, "", `/signin${options.search ?? ""}`);
  const connectivity = createFakeConnectivity(options.offline ?? false);
  const signIn = createSignIn({
    authenticator,
    pageNavigation,
    clock,
    connectivity,
  });
  const googleSignIn = createGoogleSignIn({
    authenticator: googleAuthenticator,
    pageNavigation,
    connectivity,
  });
  const render_ = () =>
    render(
      <SignInForm
        signIn={signIn}
        googleSignIn={googleSignIn}
        siteKey="site-key"
        readReturnTo={() => FROM}
      />,
      { wrapper: IntlTestProvider },
    );
  return {
    authenticator,
    googleAuthenticator,
    loadReplacing,
    clock,
    render: render_,
  };
}

function googleButton() {
  return screen.getByRole("button", { name: authText("googleContinue") });
}

async function sendEmail(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByPlaceholderText(authText("emailPlaceholder")),
    "archer@example.test",
  );
  act(() => widget.onVerify?.("check"));
  await user.click(
    screen.getByRole("button", { name: authText("emailContinue") }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  widget.onVerify = undefined;
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("SignInForm", () => {
  it("見出しを持たず、送付ボタンを「メールで続ける」で共通フォームに渡す", () => {
    // Given
    const h = setup();

    // When
    h.render();

    // Then
    expect(
      screen.getByRole("button", { name: authText("emailContinue") }),
    ).toBeVisible();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  describe("「Googleで続ける」", () => {
    it("メール入力の段階に置く", () => {
      // Given
      const h = setup();

      // When
      h.render();

      // Then
      expect(googleButton()).toBeVisible();
    });

    it("コード入力の段階には置かない", async () => {
      // Given
      const h = setup();
      h.render();
      const user = userEvent.setup();

      // When
      await sendEmail(user);

      // Then
      await screen.findByPlaceholderText(authText("otpCodePlaceholder"));
      expect(
        screen.queryByRole("button", { name: authText("googleContinue") }),
      ).toBeNull();
    });

    it("チェックを待たず、遷移元を載せた戻り先でGoogleの認証を始め、OTPの送付は始めない", async () => {
      // Given
      const h = setup();
      h.render();
      const user = userEvent.setup();

      // When
      await user.click(googleButton());

      // Then
      expect(
        h.googleAuthenticator.startGoogleSignIn,
      ).toHaveBeenCalledExactlyOnceWith({ returnPath: signInHref(FROM) });
      expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    });

    it("Googleが実行中でも、メールを入力してコードを送付できる", async () => {
      // Given
      const h = setup();
      h.googleAuthenticator.startGoogleSignIn.mockReturnValue(
        new Promise<CallResult>(() => {}),
      );
      h.render();
      const user = userEvent.setup();
      await user.click(googleButton());

      // When
      await sendEmail(user);

      // Then
      expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
        email: "archer@example.test",
        captchaToken: "check",
        shouldCreateUser: true,
      });
    });

    it("取り消しの戻りでは何も示さず、ボタンを再び押せる", async () => {
      // Given
      const h = setup({
        search: "?error=access_denied&error_description=cancelled",
      });

      // When
      h.render();

      // Then
      await waitFor(() => expect(googleButton()).toBeEnabled());
      expect(
        screen.queryByText(authText("failure.google_auth_failed")),
      ).toBeNull();
    });

    it("失敗の戻りでは「Googleでの認証に失敗しました。」を示し、ボタンを再び押せる", async () => {
      // Given
      const h = setup({ search: "?error=server_error" });

      // When
      h.render();

      // Then
      expect(
        await screen.findByText("Googleでの認証に失敗しました。"),
      ).toBeVisible();
      expect(googleButton()).toBeEnabled();
    });

    it("codeの戻りで処理中になり、交換に成功すると遷移元へ進む", async () => {
      // Given
      let finish: (result: CallResult) => void = () => {};
      const h = setup({ search: "?code=auth-code" });
      h.googleAuthenticator.exchangeGoogleCode.mockReturnValue(
        new Promise<CallResult>((resolve) => {
          finish = resolve;
        }),
      );

      // When
      h.render();

      // Then
      await waitFor(() => expect(googleButton()).toBeDisabled());
      expect(h.loadReplacing).not.toHaveBeenCalled();
      await act(async () => finish(accepted));
      expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith(FROM);
    });

    it("移動中にbfcacheで復元されると、処理中を解く", async () => {
      // Given
      const h = setup();
      h.googleAuthenticator.startGoogleSignIn.mockReturnValue(
        new Promise<CallResult>(() => {}),
      );
      h.render();
      const user = userEvent.setup();
      await user.click(googleButton());
      expect(googleButton()).toBeDisabled();

      // When
      act(() => {
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true }),
        );
      });

      // Then
      expect(googleButton()).toBeEnabled();
    });

    it("Googleにだけ残るアドレスでは、コード入力へ進まず案内を示し、ボタンを押せる", async () => {
      // Given
      const h = setup();
      h.authenticator.sendCode.mockResolvedValue({
        kind: "failed",
        failure: { kind: "google_only_address" },
      });
      h.render();
      const user = userEvent.setup();

      // When
      await sendEmail(user);

      // Then
      expect(
        await screen.findByText(authText("failure.google_only_address")),
      ).toBeVisible();
      expect(
        screen.queryByPlaceholderText(authText("otpCodePlaceholder")),
      ).toBeNull();
      expect(googleButton()).toBeEnabled();
    });
  });
});

describe("SignInFormのメールのコード", () => {
  it("メール入力に自動入力の属性を渡す", () => {
    // Given
    // When
    setup().render();
    // Then
    expect(
      screen.getByPlaceholderText(authText("emailPlaceholder")),
    ).toHaveAttribute("autocomplete", "email");
  });
  it("メールを送るとコード入力へ進む", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    // When
    await sendEmail(user);
    // Then
    expect(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeVisible();
    expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
      email: "archer@example.test",
      captchaToken: "check",
      shouldCreateUser: true,
    });
  });
  it("コード欄のEnterから確認して遷移元へ戻る", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    await sendEmail(user);
    // When
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "123456{Enter}",
    );
    // Then
    await waitFor(() =>
      expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith(FROM),
    );
    expect(h.authenticator.verifyCode).toHaveBeenCalledExactlyOnceWith({
      email: "archer@example.test",
      code: "123456",
    });
  });
  it("チェックの完了を待った送付は、届いたトークンと入力したメールで送る", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    await user.type(
      screen.getByPlaceholderText(authText("emailPlaceholder")),
      "archer@example.test",
    );
    await user.click(
      screen.getByRole("button", { name: authText("emailContinue") }),
    );
    // When
    act(() => widget.onVerify?.("late-check"));
    // Then
    await screen.findByPlaceholderText(authText("otpCodePlaceholder"));
    expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
      email: "archer@example.test",
      captchaToken: "late-check",
      shouldCreateUser: true,
    });
  });
  it("戻るとメールと待機を残しコードを破棄する", async () => {
    // Given
    setup().render();
    const user = userEvent.setup();
    await sendEmail(user);
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "123",
    );
    // When
    await user.click(screen.getByRole("button", { name: authText("back") }));
    // Then
    expect(
      screen.getByPlaceholderText(authText("emailPlaceholder")),
    ).toHaveValue("archer@example.test");
    expect(
      screen.queryByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeNull();
    expect(
      screen.getByText(authText("otpResendWait", { seconds: "60" })),
    ).toBeVisible();
  });
  it("コードの誤りと期限切れは、コード入力と値を保って、理由をコード欄の直下に示す", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    await sendEmail(user);
    h.authenticator.verifyCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "code_expired" },
    });
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "000000",
    );
    // When
    await user.click(
      screen.getByRole("button", { name: authText("otpVerify") }),
    );
    // Then
    const input = screen.getByPlaceholderText(authText("otpCodePlaceholder"));
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription(
        authText("fieldError.code.expiredOrInvalid"),
      ),
    );
    expect(input).toHaveValue("000000");
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });
});

it("送付成功から60秒の1ms前は再送を押せず、ちょうどから再送してコードを消す", async () => {
  // Given
  const h = setup();
  h.render();
  const user = userEvent.setup();
  await sendEmail(user);
  await user.type(
    screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    "123",
  );
  act(() => widget.onVerify?.("resend-check"));
  for (let second = 0; second < 59; second += 1)
    await act(() => h.clock.advanceAsync(1000));
  // When
  await act(() => h.clock.advanceAsync(999));
  const before = screen
    .getByRole("button", {
      name: authText("otpResendWait", { seconds: "1" }),
    })
    .hasAttribute("disabled");
  await act(() => h.clock.advanceAsync(1));
  await user.click(screen.getByRole("button", { name: authText("otpResend") }));
  const at = h.authenticator.sendCode.mock.calls.length;
  await act(() => h.clock.advanceAsync(1));
  // Then
  expect(before).toBe(true);
  expect(at).toBe(2);
  expect(h.authenticator.sendCode).toHaveBeenLastCalledWith({
    email: "archer@example.test",
    captchaToken: "resend-check",
    shouldCreateUser: true,
  });
  expect(
    screen.getByPlaceholderText(authText("otpCodePlaceholder")),
  ).toHaveValue("");
});

it("コードの入力から戻り、待機が終わると送付ボタンが「メールで続ける」に戻る", async () => {
  // Given
  const h = setup();
  h.render();
  const user = userEvent.setup();
  await sendEmail(user);
  await user.click(screen.getByRole("button", { name: authText("back") }));

  // When
  for (let second = 0; second < 60; second += 1)
    await act(() => h.clock.advanceAsync(1000));

  // Then
  expect(
    screen.getByRole("button", { name: authText("emailContinue") }),
  ).toBeVisible();
  expect(
    screen.queryByText(authText("otpResendWait", { seconds: "1" })),
  ).toBeNull();
});
