import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, forwardRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FlowOtpCodeStep } from "./flow-otp-code-step";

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

type Props = ComponentProps<typeof FlowOtpCodeStep>;
type State = Props["screen"]["state"];

function createStep(state: Partial<State> = {}) {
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
    verifyVariant: "default",
    onVerify: vi.fn(),
    onResend: vi.fn(),
  } satisfies Props;
  return { props, dispatch };
}

function renderStep(props: Props) {
  return render(<FlowOtpCodeStep {...props} />, { wrapper: IntlTestProvider });
}

function codeInput() {
  return screen.getByPlaceholderText(authText("otpCodePlaceholder"));
}

describe("FlowOtpCodeStep", () => {
  describe("流れの状態の表示", () => {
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
});
