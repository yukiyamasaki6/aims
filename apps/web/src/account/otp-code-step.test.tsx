import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, forwardRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { AUTH_CODE_LENGTH } from "./auth-code";
import { OtpCodeStep } from "./otp-code-step";

const authText = translatorFor("auth");

const widget = vi.hoisted(() => ({
  onVerify: undefined as ((token: string | null) => void) | undefined,
  onFailed: undefined as (() => void) | undefined,
}));

// 外部のTurnstileウィジェット（iframe）を包むコンポーネントのため境界としてモックする。
vi.mock("./turnstile", () => ({
  Turnstile: forwardRef<
    unknown,
    { onVerify: (token: string | null) => void; onFailed: () => void }
  >(function TurnstileStub({ onVerify, onFailed }) {
    widget.onVerify = onVerify;
    widget.onFailed = onFailed;
    return <div data-testid="turnstile-stub" />;
  }),
}));

type Props = ComponentProps<typeof OtpCodeStep>;
type State = Props["screen"]["state"];

function createStep(
  state: Partial<State> = {},
  overrides: Partial<Omit<Props, "screen">> = {},
) {
  const dispatch = vi.fn();
  const props = {
    email: "archer@example.test",
    screen: {
      state: {
        fieldErrors: {},
        pending: null,
        error: null,
        resendCooldown: 0,
        ...state,
      },
      view: { dispatch },
      checkRef: { current: undefined },
    },
    siteKey: "site-key",
    checkProps: { waiting: false, onFailed: vi.fn() },
    verifyLabel: authText("otpVerify"),
    verifyVariant: "default" as const,
    onVerify: vi.fn(),
    onResend: vi.fn(),
    ...overrides,
  };
  return { props, dispatch };
}

function renderStep(props: Props) {
  return render(<OtpCodeStep {...props} />, { wrapper: IntlTestProvider });
}

function codeInput() {
  return screen.getByPlaceholderText(authText("otpCodePlaceholder"));
}

describe("OtpCodeStep", () => {
  describe("表示", () => {
    it("メールアドレスを含む説明と迷惑メールの案内と戻るを描く", () => {
      // Given

      // When
      renderStep(createStep({}, { email: "me@example.com" }).props);

      // Then
      expect(
        screen.getByText(
          authText("otpDescription", { email: "me@example.com" }),
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(authText("otpSpamNote"))).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: authText("back") }),
      ).toBeInTheDocument();
    });

    it("認証コードの欄に、nameとメールのコードの自動入力のautocompleteを付け、最大長をドメインの認証コードの桁数にする", () => {
      // Given

      // When
      renderStep(createStep().props);

      // Then
      expect(codeInput()).toHaveAttribute("name", "code");
      expect(codeInput()).toHaveAttribute("autocomplete", "one-time-code");
      expect(codeInput()).toHaveAttribute(
        "maxlength",
        String(AUTH_CODE_LENGTH),
      );
    });

    it("流れの失敗とコードの不備を、それぞれの文言で描き、コードの不備はコード欄と結びつける", () => {
      // Given

      // When
      const { props } = createStep({
        error: "unreachable",
        fieldErrors: { code: "expiredOrInvalid" },
      });
      renderStep(props);

      // Then
      expect(
        screen.getByText(authText("failure.unreachable")),
      ).toBeInTheDocument();
      expect(codeInput()).toHaveAccessibleDescription(
        authText("fieldError.code.expiredOrInvalid"),
      );
      expect(codeInput()).toHaveAttribute("aria-invalid", "true");
    });

    it("渡された文言を確認ボタンに描く", () => {
      // Given

      // When
      const { props } = createStep(
        {},
        {
          verifyLabel: authText("deleteAccountVerify"),
          verifyVariant: "destructive",
        },
      );
      renderStep(props);

      // Then
      expect(
        screen.getByRole("button", { name: authText("deleteAccountVerify") }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: authText("otpVerify") }),
      ).toBeNull();
    });
  });

  describe("操作の接続", () => {
    it("入力したコードを持ち、確認の送信で、そのコードをonVerifyへ渡す", async () => {
      // Given
      const { props } = createStep();
      renderStep(props);
      const user = userEvent.setup();

      // When
      await user.type(codeInput(), "123456{Enter}");

      // Then
      expect(props.onVerify).toHaveBeenCalledExactlyOnceWith("123456");
    });

    it("再送を押すとonResendを呼ぶ", async () => {
      // Given
      const { props } = createStep();
      renderStep(props);

      // When
      await userEvent.click(
        screen.getByRole("button", { name: authText("otpResend") }),
      );

      // Then
      expect(props.onResend).toHaveBeenCalledTimes(1);
    });

    it("本文の「戻る」を押すと、流れへ戻る出来事を送る", async () => {
      // Given
      const { props, dispatch } = createStep();
      renderStep(props);
      const user = userEvent.setup();

      // When
      await user.click(screen.getByRole("button", { name: authText("back") }));

      // Then
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({
        type: "emailStepReturned",
      });
    });

    it("チェックの完了を流れへ送り、チェックの失敗をcheckPropsの通知先へ渡す", () => {
      // Given
      const { props, dispatch } = createStep();
      renderStep(props);

      // When
      widget.onVerify?.("check");
      widget.onFailed?.();

      // Then
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({
        type: "captchaChecked",
        token: "check",
      });
      expect(props.checkProps.onFailed).toHaveBeenCalledTimes(1);
    });
  });

  describe("処理中の表示", () => {
    it.each([
      ["verify", "otpVerify", "otpResend"],
      ["send", "otpResend", "otpVerify"],
    ] as const)(
      "%sの処理中は、3つのボタンを無効にし、その操作のボタンだけにスピナーを出す",
      (pending, spinning, still) => {
        // Given

        // When
        renderStep(createStep({ pending }).props);

        // Then
        for (const name of [
          authText("otpVerify"),
          authText("otpResend"),
          authText("back"),
        ]) {
          expect(screen.getByRole("button", { name }), name).toBeDisabled();
        }
        expect(
          screen
            .getByRole("button", { name: authText(spinning) })
            .querySelector("svg"),
        ).not.toBeNull();
        expect(
          screen
            .getByRole("button", { name: authText(still) })
            .querySelector("svg"),
        ).toBeNull();
      },
    );
  });

  describe("再送ボタンの表示", () => {
    it("再送待機中は、再送ボタンを押せなくし、スピナーは出さない", () => {
      // Given

      // When
      renderStep(createStep({ resendCooldown: 30 }).props);

      // Then
      const button = screen.getByRole("button", {
        name: authText("otpResendWait", { seconds: "30" }),
      });
      expect(button).toBeDisabled();
      expect(button.querySelector("svg")).toBeNull();
    });

    it("クールダウンの境界（0/1秒）で、1秒のみ残り秒数を表示する", () => {
      // Given

      // When
      const { unmount } = renderStep(createStep({ resendCooldown: 0 }).props);
      const zeroLabel = screen.getByRole("button", {
        name: new RegExp(`^${authText("otpResend")}`),
      }).textContent;
      unmount();
      renderStep(createStep({ resendCooldown: 1 }).props);
      const oneLabel = screen.getByRole("button", {
        name: new RegExp(`^${authText("otpResend")}`),
      }).textContent;

      // Then
      expect(zeroLabel).toBe(authText("otpResend"));
      expect(oneLabel).toBe("再送（1秒）");
    });
  });
});
