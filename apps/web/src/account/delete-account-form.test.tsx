import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { AccountSettings } from "./account-settings";
import {
  createAccountHarness,
  dbError,
  renderWithAccount,
} from "./account-test-helpers";

const authText = translatorFor("auth");

const widget = vi.hoisted(() => ({
  onVerify: undefined as ((token: string | null) => void) | undefined,
  onFailed: undefined as (() => void) | undefined,
  reset: vi.fn(),
}));

vi.mock("./turnstile", () => ({
  Turnstile: forwardRef<
    unknown,
    { onVerify: (token: string | null) => void; onFailed?: () => void }
  >(function TurnstileStub({ onVerify, onFailed }, ref) {
    widget.onVerify = onVerify;
    widget.onFailed = onFailed;
    useImperativeHandle(ref, () => ({ reset: widget.reset }));
    return <div data-testid="turnstile-stub" />;
  }),
}));

// 設定パネルのアカウント削除の画面を描く。削除のDB関数の呼び出しは`h.rpc`で観測する。
function setup({ offline = false }: { offline?: boolean } = {}) {
  const harness = createAccountHarness({
    offline,
    here: "/rounds#settings/account/delete-account",
  });
  const onBack = vi.fn();
  const rendered = renderWithAccount(
    harness.account,
    <AccountSettings
      view="delete-account"
      onMove={vi.fn()}
      onBack={onBack}
      takeGoogleReturn={() => null}
    />,
  );
  return { ...harness, onBack, ...rendered };
}

function submitButton() {
  return screen.getByRole("button", { name: authText("deleteAccountSubmit") });
}
function noticeIsShown() {
  return screen.queryByText(authText("deleteAccountIrreversible")) !== null;
}
// チェックが完了した状態で「アカウントを削除」を押し、コード入力まで進める。
async function enterCode(user: ReturnType<typeof userEvent.setup>) {
  act(() => widget.onVerify?.("check"));
  await user.click(submitButton());
  await screen.findByPlaceholderText(authText("otpCodePlaceholder"));
}
function headerBackButton() {
  return within(screen.getByRole("banner")).getByRole("button", {
    name: authText("back"),
  });
}
function resendWaitButton(seconds: number) {
  return screen.getByRole("button", {
    name: authText("otpResendWait", { seconds: String(seconds) }),
  });
}
// コードを入力して「確認して削除」を押す。
async function confirmWithCode(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    "123456",
  );
  await user.click(
    screen.getByRole("button", { name: authText("deleteAccountVerify") }),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  widget.onVerify = undefined;
  widget.onFailed = undefined;
});

describe("削除画面の意思確認", () => {
  it("開くと、取り消せない旨と削除内容の注意書きと「アカウントを削除」ボタンを表示し、削除を呼ばない", () => {
    // Given
    // When
    const h = setup();
    // Then
    expect(
      screen.getByText(authText("deleteAccountIrreversible")),
    ).toBeVisible();
    expect(screen.getByText(authText("deleteAccountPrompt"))).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(submitButton()).toBeVisible();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
  });
  it("チェックが完了してから「アカウントを削除」を押すと、現在メールへコードを送り、削除を呼ばずコード入力へ進む", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    act(() => widget.onVerify?.("check"));
    // When
    await user.click(submitButton());
    // Then
    expect(
      await screen.findByRole("button", {
        name: authText("deleteAccountVerify"),
      }),
    ).toBeVisible();
    expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
      email: "archer@example.test",
      captchaToken: "check",
      shouldCreateUser: false,
    });
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("チェックが未完了でも押下を受け付け、同じ画面のまま同じボタンが処理中になり、送付も削除も始めない", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    // When
    await user.click(submitButton());
    // Then
    expect(submitButton()).toBeDisabled();
    expect(noticeIsShown()).toBe(true);
    expect(within(screen.getByRole("main")).getAllByRole("button")).toEqual([
      submitButton(),
    ]);
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("チェックが未完了の押下の後にチェックが完了すると、押し直さずに自動でコードを送ってコード入力へ進む", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    await user.click(submitButton());
    // When
    act(() => widget.onVerify?.("check"));
    // Then
    expect(
      await screen.findByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeVisible();
    expect(h.authenticator.sendCode).toHaveBeenCalledOnce();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("意思確認でヘッダーの戻るを押すと分類へ戻り削除を開始しない", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    // When
    await user.click(headerBackButton());
    // Then
    expect(h.onBack).toHaveBeenCalledOnce();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("直近のログインの送信間隔などでコードの送付が拒否されると、コード入力へ進まず、意思確認に留まって理由を示し、削除を呼ばない", async () => {
    // Given
    const h = setup();
    h.authenticator.sendCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "rate_limited" },
    });
    const user = userEvent.setup();
    act(() => widget.onVerify?.("check"));
    // When
    await user.click(submitButton());
    // Then
    expect(
      await screen.findByText(authText("failure.rate_limited")),
    ).toBeVisible();
    expect(submitButton()).toBeEnabled();
    expect(noticeIsShown()).toBe(true);
    expect(
      screen.queryByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeNull();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("チェックの完了を待つ間は、送信のボタンを押せない", async () => {
    // Given
    setup();
    const user = userEvent.setup();

    // When
    await user.click(submitButton());

    // Then
    expect(submitButton()).toBeDisabled();
  });

  it("チェックの完了を待つ間にチェックが失敗すると、コードを送らず、意思確認に留まって理由を示し、処理中を解く", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    await user.click(submitButton());
    // When
    act(() => widget.onFailed?.());
    // Then
    expect(
      await screen.findByText(authText("fieldError.captcha.incomplete")),
    ).toBeVisible();
    expect(submitButton()).toBeEnabled();
    expect(noticeIsShown()).toBe(true);
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("削除画面のコード入力", () => {
  it("送付先とコード欄と再送の残り秒数と迷惑メールの案内と「確認して削除」を表示し、本文の「戻る」と削除の注意書きを表示しない", async () => {
    // Given
    setup();
    const user = userEvent.setup();
    // When
    await enterCode(user);
    // Then
    expect(screen.getByText(/archer@example\.test/)).toBeVisible();
    expect(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: authText("otpResendWait", { seconds: "60" }),
      }),
    ).toBeVisible();
    expect(screen.getByText(authText("otpSpamNote"))).toBeVisible();
    expect(
      within(screen.getByRole("main")).queryByRole("button", {
        name: authText("back"),
      }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: authText("deleteAccountVerify") }),
    ).toBeVisible();
    expect(noticeIsShown()).toBe(false);
    expect(screen.queryByText(authText("deleteAccountPrompt"))).toBeNull();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });
  it("コードを入力して「確認して削除」を押すと、入力したコードで確認を頼み、遷移元なしのサインインへ進む", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    await enterCode(user);
    // When
    await confirmWithCode(user);
    // Then
    expect(h.authenticator.verifyCode).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ email: "archer@example.test", code: "123456" }),
    );
    expect(h.page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin");
  });
  it("確認後の削除が失敗で終わると、意思確認へ戻り、その他の失敗を赤で示し、注意書きと再送待機中のボタンを表示する", async () => {
    // Given
    const h = setup();
    h.rpc.mockResolvedValue(dbError("delete_failed"));
    const user = userEvent.setup();
    await enterCode(user);
    // When
    await confirmWithCode(user);
    // Then
    const message = await screen.findByText(authText("failure.other"));
    expect(message).toBeVisible();
    // 失敗は赤、案内は通常色で描き分ける。失敗の色の指定を持つことで区別する。
    expect(message).toHaveClass("text-destructive");
    expect(noticeIsShown()).toBe(true);
    expect(resendWaitButton(60)).toBeDisabled();
    expect(
      screen.queryByPlaceholderText(authText("otpCodePlaceholder")),
    ).toBeNull();
  });
  it("コード入力で再送待機の60秒とチェックの取り直しの後に再送を押すと、入力したコードを消して新しいチェックの結果で現在メールへ送り直す", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();
    await enterCode(user);
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "123",
    );
    act(() => widget.onVerify?.("resend-check"));
    for (let second = 0; second < 60; second += 1)
      await act(() => h.clock.advanceAsync(1000));
    // When
    await user.click(
      screen.getByRole("button", { name: authText("otpResend") }),
    );
    // Then
    await waitFor(() =>
      expect(
        screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      ).toHaveValue(""),
    );
    expect(h.authenticator.sendCode).toHaveBeenCalledTimes(2);
    expect(h.authenticator.sendCode).toHaveBeenLastCalledWith({
      email: "archer@example.test",
      captchaToken: "resend-check",
      shouldCreateUser: false,
    });
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
