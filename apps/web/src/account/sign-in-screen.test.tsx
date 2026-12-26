import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInHref } from "@/auth-routes";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { CallResult } from "@/session";
import {
  createAccountHarness,
  renderWithAccount,
  SITE_KEY,
} from "./account-test-helpers";
import { SignInScreen } from "./sign-in-screen";

const authText = translatorFor("auth");
const legalText = translatorFor("legal");
const sharedText = translatorFor("shared");

const accepted: CallResult = { kind: "accepted" };

const widget = vi.hoisted(() => ({
  onVerify: undefined as ((token: string | null) => void) | undefined,
  onFailed: undefined as (() => void) | undefined,
  siteKey: undefined as string | undefined,
  waiting: undefined as boolean | undefined,
}));

// セキュリティチェックは外部のウィジェットのため、トークンを発行できる代役に差し替える。
vi.mock("./turnstile", () => ({
  Turnstile: forwardRef<
    unknown,
    {
      siteKey: string;
      onVerify: (token: string | null) => void;
      onFailed: () => void;
      waiting: boolean;
    }
  >(function TurnstileStub({ siteKey, onVerify, onFailed, waiting }, ref) {
    widget.onVerify = onVerify;
    widget.onFailed = onFailed;
    widget.siteKey = siteKey;
    widget.waiting = waiting;
    useImperativeHandle(ref, () => ({ reset: () => {} }));
    return null;
  }),
}));

const FROM = "/rounds/history#settings/account";

// 画面は、今のURLのクエリから遷移元とGoogleの戻りを読む。
function setup(options: { search?: string; offline?: boolean } = {}) {
  const h = createAccountHarness({ offline: options.offline });
  const extra = options.search ? `&${options.search.slice(1)}` : "";
  window.history.replaceState(
    null,
    "",
    `/signin?returnTo=${encodeURIComponent(FROM)}${extra}`,
  );
  h.page.here.mockImplementation(
    () => window.location.pathname + window.location.search,
  );
  return {
    ...h,
    loadReplacing: h.page.loadReplacing,
    render: () => renderWithAccount(h.account, <SignInScreen />),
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
  widget.onVerify = undefined;
  widget.onFailed = undefined;
  widget.siteKey = undefined;
  widget.waiting = undefined;
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("サインインの画面の枠", () => {
  it("紹介画面へのロゴのリンクをヘッダーに、フォームをmain要素の中に描き、文脈のサイトキーをチェックへ渡す", () => {
    // Given
    const h = setup();

    // When
    h.render();

    // Then
    expect(
      within(screen.getByRole("banner")).getByRole("link", {
        name: sharedText("logoAlt"),
      }),
    ).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(main).toContainElement(
      screen.getByRole("button", { name: authText("emailContinue") }),
    );
    expect(widget.siteKey).toBe(SITE_KEY);
  });

  it("同意の文に、利用規約とプライバシーポリシーを別のタブで開くリンクを描く", () => {
    // Given
    const h = setup();

    // When
    h.render();

    // Then
    for (const kind of ["terms", "privacy"] as const) {
      const link = screen.getByRole("link", { name: legalText(kind) });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("コード入力の段階には、同意の文を出さない", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();

    // When
    await sendEmail(user);

    // Then
    await screen.findByPlaceholderText(authText("otpCodePlaceholder"));
    for (const kind of ["terms", "privacy"] as const) {
      expect(screen.queryByRole("link", { name: legalText(kind) })).toBeNull();
    }
  });
});

describe("サインインの画面", () => {
  describe("「Googleで続ける」", () => {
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
      expect(h.authenticator.startGoogleSignIn).toHaveBeenCalledExactlyOnceWith(
        { returnPath: signInHref(FROM) },
      );
      expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    });

    it("戻り先の遷移元は、描いた時点でなく、押した時点のURLから読む", async () => {
      // Given
      const h = setup();
      h.render();
      const user = userEvent.setup();
      window.history.replaceState(null, "", "/signin?returnTo=%2Frounds%2Fnew");

      // When
      await user.click(googleButton());

      // Then
      expect(h.authenticator.startGoogleSignIn).toHaveBeenCalledExactlyOnceWith(
        { returnPath: signInHref("/rounds/new") },
      );
    });

    it("Googleが実行中でも、メールを入力してコードを送付できる", async () => {
      // Given
      const h = setup();
      h.authenticator.startGoogleSignIn.mockReturnValue(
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
      h.authenticator.exchangeGoogleCode.mockReturnValue(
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
      h.authenticator.startGoogleSignIn.mockReturnValue(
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
      expect(screen.queryByText(authText("failure.offline"))).toBeNull();
    });

    it("移動中に、bfcacheからの復元でない表示(persistedが偽)では、処理中を解かない", async () => {
      // Given
      const h = setup();
      h.authenticator.startGoogleSignIn.mockReturnValue(
        new Promise<CallResult>(() => {}),
      );
      h.render();
      const user = userEvent.setup();
      await user.click(googleButton());

      // When
      act(() => {
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: false }),
        );
      });

      // Then
      expect(googleButton()).toBeDisabled();
    });

    it("失敗を示している間にbfcacheで復元されても、失敗の表示を残す", async () => {
      // Given
      const h = setup({ search: "?error=server_error" });
      h.render();
      await screen.findByText(authText("failure.google_auth_failed"));

      // When
      act(() => {
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true }),
        );
      });

      // Then
      expect(
        screen.getByText(authText("failure.google_auth_failed")),
      ).toBeVisible();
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

describe("サインインの画面のメールのコード", () => {
  it("コード欄に、ワンタイムコードの自動入力の属性を渡す", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();

    // When
    await sendEmail(user);

    // Then
    expect(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    ).toHaveAttribute("autocomplete", "one-time-code");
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
  it("送付の処理中は、メール欄を編集できない", async () => {
    // Given
    const h = setup();
    h.authenticator.sendCode.mockReturnValue(new Promise(() => {}));
    h.render();
    const user = userEvent.setup();
    await sendEmail(user);

    // When
    const field = screen.getByPlaceholderText(authText("emailPlaceholder"));
    await user.type(field, "x");

    // Then
    expect(field).toHaveValue("archer@example.test");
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
  it("コード欄は、6桁までしか入力できない", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    await sendEmail(user);
    // When
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "1234567",
    );
    // Then
    expect(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    ).toHaveValue("123456");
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
  it("チェックの完了を待つ間は、送信のボタンを押せない", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    await user.type(
      screen.getByPlaceholderText(authText("emailPlaceholder")),
      "archer@example.test",
    );

    // When
    await user.click(
      screen.getByRole("button", { name: authText("emailContinue") }),
    );

    // Then
    expect(
      screen.getByRole("button", { name: authText("emailContinue") }),
    ).toBeDisabled();
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
  });
  // チェックの待ちを解く結線は、メールの確認コードを使う3機能(サインイン・メール変更・退会)で共通のため、ここだけが持つ。
  it("チェックの完了を待つ間にチェックが失敗すると、送付せず、チェックの失敗の文言を示し、送信のボタンを押せるようにする", async () => {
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
    act(() => widget.onFailed?.());
    // Then
    expect(
      await screen.findByText(authText("fieldError.captcha.incomplete")),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: authText("emailContinue") }),
    ).toBeEnabled();
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
  });

  it("確認の処理中に戻るを押しても、コード入力のままになる", async () => {
    // Given
    const h = setup();
    h.render();
    const user = userEvent.setup();
    await sendEmail(user);
    h.authenticator.verifyCode.mockReturnValue(new Promise(() => {}));
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "123456",
    );
    await user.click(
      screen.getByRole("button", { name: authText("otpVerify") }),
    );
    const back = screen.getByRole("button", { name: authText("back") });

    // When
    await user.click(back);

    // Then
    expect(
      screen
        .getByRole("button", { name: authText("otpVerify") })
        .querySelector("svg"),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: new RegExp(`^${authText("otpResend")}`) })
        .querySelector("svg"),
    ).toBeNull();
    expect(back).toBeDisabled();
    expect(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeVisible();
    expect(
      screen.queryByPlaceholderText(authText("emailPlaceholder")),
    ).toBeNull();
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
    expect(screen.queryByRole("button", { name: authText("back") })).toBeNull();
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

it("送付成功から60秒が過ぎるまで再送を押せず、過ぎると再送してコードを消す", async () => {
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
  const waitingButton = (seconds: string) =>
    screen.getByRole("button", {
      name: authText("otpResendWait", { seconds }),
    });
  for (let second = 0; second < 59; second += 1)
    await act(() => h.clock.advanceAsync(1000));
  const disabledAtLastSecond = waitingButton("1").hasAttribute("disabled");

  // When
  await act(() => h.clock.advanceAsync(1000));
  await user.click(screen.getByRole("button", { name: authText("otpResend") }));

  // Then
  expect(disabledAtLastSecond).toBe(true);
  expect(h.authenticator.sendCode).toHaveBeenCalledTimes(2);
  expect(h.authenticator.sendCode).toHaveBeenLastCalledWith({
    email: "archer@example.test",
    captchaToken: "resend-check",
    shouldCreateUser: true,
  });
  expect(
    screen.getByPlaceholderText(authText("otpCodePlaceholder")),
  ).toHaveValue("");
});

it("コードの入力から戻ると、待機が終わるまで送付ボタンを押せず、終わると「メールで続ける」に戻る", async () => {
  // Given
  const h = setup();
  h.render();
  const user = userEvent.setup();
  await sendEmail(user);
  await user.click(screen.getByRole("button", { name: authText("back") }));
  for (let second = 0; second < 59; second += 1)
    await act(() => h.clock.advanceAsync(1000));
  const disabledAtLastSecond = screen
    .getByRole("button", { name: authText("otpResendWait", { seconds: "1" }) })
    .hasAttribute("disabled");

  // When
  await act(() => h.clock.advanceAsync(1000));

  // Then
  expect(disabledAtLastSecond).toBe(true);
  expect(
    screen.getByRole("button", { name: authText("emailContinue") }),
  ).toBeEnabled();
  expect(
    screen.queryByText(authText("otpResendWait", { seconds: "1" })),
  ).toBeNull();
});

it("チェックの完了を待つ送付の間だけ、チェックの部品に待ちを伝える", async () => {
  // Given
  const h = setup();
  h.render();
  const user = userEvent.setup();
  await user.type(
    screen.getByPlaceholderText(authText("emailPlaceholder")),
    "archer@example.test",
  );
  const before = widget.waiting;

  // When
  await user.click(
    screen.getByRole("button", { name: authText("emailContinue") }),
  );
  const waiting = widget.waiting;
  act(() => widget.onVerify?.("late-check"));

  // Then
  expect(before).toBe(false);
  expect(waiting).toBe(true);
  await screen.findByPlaceholderText(authText("otpCodePlaceholder"));
  expect(widget.waiting).toBe(false);
});

it("再送の処理中は、再送のボタンだけにスピナーを出し、確認と再送を押せなくする", async () => {
  // Given
  const h = setup();
  h.render();
  const user = userEvent.setup();
  await sendEmail(user);
  act(() => widget.onVerify?.("resend-check"));
  for (let second = 0; second < 60; second += 1)
    await act(() => h.clock.advanceAsync(1000));
  h.authenticator.sendCode.mockReturnValue(new Promise(() => {}));

  // When
  await user.click(screen.getByRole("button", { name: authText("otpResend") }));

  // Then
  const resend = screen.getByRole("button", { name: authText("otpResend") });
  const verify = screen.getByRole("button", { name: authText("otpVerify") });
  expect(resend).toBeDisabled();
  expect(verify).toBeDisabled();
  expect(resend.querySelector("svg")).not.toBeNull();
  expect(verify.querySelector("svg")).toBeNull();
});
