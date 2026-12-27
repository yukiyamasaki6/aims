import { describe, expect, it } from "vitest";
import type { CallResult, CodeVerification } from "@/session";
import { createAccountHarness } from "./account-test-helpers";
import {
  type EmailOtpEvent,
  type EmailOtpFlow,
  emailOtpReducer,
  initialEmailOtpFlow,
} from "./email-otp-flow";
import { screenHarness } from "./screen-view-test-helpers";

// token: 画面が持つセキュリティチェックのトークン(既定は完了済み。nullはチェック未完了)。
function setup({
  offline = false,
  token = "check",
}: {
  offline?: boolean;
  token?: string | null;
} = {}) {
  const h = createAccountHarness({ offline, here: "/signin" });
  const harness = screenHarness<EmailOtpFlow, EmailOtpEvent>(emailOtpReducer);
  const view = harness.viewOf({
    ...initialEmailOtpFlow,
    captchaToken: token,
  });
  return {
    ...harness,
    view,
    authenticator: h.authenticator,
    connectivity: h.connectivity,
    clock: h.clock,
    loadReplacing: h.page.loadReplacing,
    here: h.page.here,
    procedure: h.account.signIn,
  };
}
const email = "archer@example.test";

describe("ログインの入口", () => {
  it("確認の時点の遷移元が経路の規則で拒否される値(外部のURL)なら、確認後にホームへ移る", async () => {
    // Given
    const h = setup();
    h.here.mockReturnValue(
      `/signin?returnTo=${encodeURIComponent("https://external.example")}`,
    );
    await h.procedure.sendCode({ email }, h.view);
    // When
    await h.procedure.verifyCode({ email, code: "123456" }, h.view);
    // Then
    expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith("/rounds");
  });
});

describe("サインインの手続き", () => {
  it("コードを送付して確認すると、遷移元へ移り、確認の実行中のままにする", async () => {
    // Given
    const h = setup();
    h.here.mockReturnValue("/signin?returnTo=%2Frounds%2Fhistory");
    await h.procedure.sendCode({ email }, h.view);
    // When
    await h.procedure.verifyCode({ email, code: "123456" }, h.view);
    // Then
    expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
      email,
      captchaToken: "check",
      shouldCreateUser: true,
    });
    expect(h.authenticator.verifyCode).toHaveBeenCalledExactlyOnceWith({
      email,
      code: "123456",
    });
    expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith("/rounds/history");
    expect(h.view.observedState.pending).toBe("verify");
  });
  it("確認の応答を待つ間に別の画面へ移っていれば、移らない", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    const response = Promise.withResolvers<CodeVerification>();
    h.authenticator.verifyCode.mockReturnValue(response.promise);
    const verifying = h.procedure.verifyCode({ email, code: "123456" }, h.view);
    // When
    h.here.mockReturnValue("/");
    response.resolve({ kind: "verified" });
    await verifying;
    // Then
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });
  it("確認の失敗(rate_limited)を成功にせず、コード入力の段階で理由を示す", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    h.authenticator.verifyCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "rate_limited" },
    });
    // When
    await h.procedure.verifyCode({ email, code: "123456" }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "code",
      pending: null,
      error: "rate_limited",
    });
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });
  it("確認失敗後は同じ送付先で再試行できる", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    h.authenticator.verifyCode.mockResolvedValueOnce({
      kind: "failed",
      failure: { kind: "other" },
    });
    await h.procedure.verifyCode({ email, code: "000000" }, h.view);
    // When
    await h.procedure.verifyCode({ email, code: "123456" }, h.view);
    // Then
    expect(h.loadReplacing).toHaveBeenCalledOnce();
    expect(h.view.observedState.error).toBeNull();
  });
  it("オフラインでは送付もチェック待機も開始しない", async () => {
    // Given
    const h = setup({ offline: true });
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.view.observedState).toMatchObject({
      pending: null,
      awaitingCheck: false,
      error: "offline",
      captchaToken: "check",
    });
  });
});

it("送付拒否はCAPTCHAを取り直し送信段階に留まる", async () => {
  // Given
  const h = setup();
  h.authenticator.sendCode.mockResolvedValue({
    kind: "failed",
    failure: { kind: "captcha_failed" },
  });
  // When
  await h.procedure.sendCode({ email }, h.view);
  // Then
  expect(h.view.observedState).toMatchObject({
    step: "email",
    pending: null,
    captchaToken: null,
    error: "captcha_failed",
    resendCooldown: 0,
  });
  expect(h.resetCheck).toHaveBeenCalledOnce();
  expect(h.loadReplacing).not.toHaveBeenCalled();
});

it("確認中の二重操作で確認も送付も重複させない", async () => {
  // Given
  const h = setup();
  await h.procedure.sendCode({ email }, h.view);
  const response = Promise.withResolvers<CodeVerification>();
  h.authenticator.verifyCode.mockReturnValue(response.promise);
  const first = h.procedure.verifyCode({ email, code: "123456" }, h.view);
  // When
  await h.procedure.verifyCode({ email, code: "123456" }, h.view);
  await h.procedure.sendCode({ email }, h.view);
  response.resolve({ kind: "verified" });
  await first;
  // Then
  expect(h.authenticator.verifyCode).toHaveBeenCalledOnce();
  expect(h.authenticator.sendCode).toHaveBeenCalledOnce();
  expect(h.loadReplacing).toHaveBeenCalledOnce();
});

// メールの確認コードの送付・確認の規則(サインイン・アカウント削除・メール変更が使う)の詳細は、ここで1回だけ持つ。
describe("コードの送付と再送の待機", () => {
  it("送付が受理されると、コード入力へ進み、再送の待機を60秒で始め、チェックのトークンを使い切り、コード欄を作り直させ、チェックをやり直させる", async () => {
    // Given
    const h = setup();
    const before = h.view.observedState.generation;
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "code",
      pending: null,
      captchaToken: null,
      resendCooldown: 60,
      error: null,
    });
    expect(h.view.observedState.generation).toBeGreaterThan(before);
    expect(h.resetCheck).toHaveBeenCalledOnce();
  });
  it("再送が受理されるたびに、コード欄を作り直させる", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    const first = h.view.observedState.generation;
    h.view.dispatch({ type: "captchaChecked", token: "resend-check" });
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.authenticator.sendCode).toHaveBeenCalledTimes(2);
    expect(h.view.observedState.generation).toBeGreaterThan(first);
  });
  it("待機は、1秒の1ms前には進めず、1秒ごとに1ずつ減り、0より小さくならない", () => {
    // Given
    const h = setup();
    const view = h.viewOf({ ...initialEmailOtpFlow, resendCooldown: 60 });
    const remaining = () => view.observedState.resendCooldown;
    h.procedure.tickCooldown(view.dispatch);
    h.clock.advance(999);
    const before = remaining();
    // When
    h.clock.advance(1);
    const afterOne = remaining();
    for (let second = 1; second < 60; second += 1) {
      h.procedure.tickCooldown(view.dispatch);
      h.clock.advance(1000);
    }
    const atZero = remaining();
    h.procedure.tickCooldown(view.dispatch);
    h.clock.advance(1000);
    // Then
    expect(before).toBe(60);
    expect(afterOne).toBe(59);
    expect(atZero).toBe(0);
    expect(remaining()).toBe(0);
  });
  it("メール入力へ戻ると、コード入力の失敗とトークンを消し、再送の待機は保持する", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    h.authenticator.verifyCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "code_expired" },
    });
    await h.procedure.verifyCode({ email, code: "000000" }, h.view);
    h.view.dispatch({ type: "captchaChecked", token: "next-check" });
    h.view.dispatch({ type: "cooldownTicked" });
    // When
    h.view.dispatch({ type: "emailStepReturned" });
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "email",
      resendCooldown: 59,
      captchaToken: null,
      error: null,
      fieldErrors: {},
    });
  });
});

describe("送付の開始の判定", () => {
  it.each([
    ["未入力", "", "required"],
    ["@がない", "userexample.com", "invalidFormat"],
    ["ドメインに.がない", "user@example", "invalidFormat"],
    ["ローカル部が空", "@example.com", "invalidFormat"],
    ["ドメインが空", "user@.com", "invalidFormat"],
    ["トップレベルが空", "user@example.", "invalidFormat"],
    ["ローカル部に空白を含む", "us er@example.com", "invalidFormat"],
    ["ドメインに空白を含む", "user@exam ple.com", "invalidFormat"],
    ["トップレベルに空白を含む", "user@example.c om", "invalidFormat"],
    ["末尾に空白を含む", "user@example.com ", "invalidFormat"],
    ["@が2つある", "a@b@example.com", "invalidFormat"],
  ] as const)(
    "メールが%sなら、オフラインより先に欄の誤りとして示し、送付しない",
    async (_name, input, kind) => {
      // Given
      const h = setup({ offline: true });
      // When
      await h.procedure.sendCode({ email: input }, h.view);
      // Then
      expect(h.authenticator.sendCode).not.toHaveBeenCalled();
      expect(h.view.observedState.fieldErrors.email).toBe(kind);
      expect(h.view.observedState).toMatchObject({
        error: null,
        pending: null,
      });
    },
  );
  it("チェックが未完了の押下は、送付せず、実行中のまま待つ", async () => {
    // Given
    const h = setup({ token: null });
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.view.observedState).toMatchObject({
      pending: "send",
      awaitingCheck: true,
    });
  });
  it("チェックが未完了の押下は、トークンが届いた後の再開で、届いたトークンを付けて送る", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    h.view.dispatch({ type: "captchaChecked", token: "late-check" });
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.authenticator.sendCode).toHaveBeenCalledExactlyOnceWith({
      email,
      captchaToken: "late-check",
      shouldCreateUser: true,
    });
    expect(h.view.observedState.awaitingCheck).toBe(false);
  });
  it("チェックを待つ間に待ちが解けると、実行中をやめ、チェックの誤りを示す", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    // When
    h.view.dispatch({ type: "checkWaitReleased" });
    // Then
    expect(h.view.observedState).toMatchObject({
      pending: null,
      awaitingCheck: false,
      fieldErrors: { captcha: "incomplete" },
    });
  });
  it("待ちでないときの待ちを解く通知は、状態を変えない", () => {
    // Given
    const h = setup();
    const before = h.view.observedState;
    // When
    h.view.dispatch({ type: "checkWaitReleased" });
    // Then
    expect(h.view.observedState).toEqual(before);
  });
  it("トークンが届くと、示していたチェックの誤りを消し、届いたトークンを持つ", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    h.view.dispatch({ type: "checkWaitReleased" });
    // When
    h.view.dispatch({ type: "captchaChecked", token: "arrived" });
    // Then
    expect(h.view.observedState.captchaToken).toBe("arrived");
    expect(h.view.observedState.fieldErrors.captcha).toBeUndefined();
  });
  it("チェックを待つ間にトークンが失効(null)しても、待ちを続ける", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    // When
    h.view.dispatch({ type: "captchaChecked", token: null });
    // Then
    expect(h.view.observedState).toMatchObject({
      pending: "send",
      awaitingCheck: true,
    });
  });
  it("トークンが失効(null)しても、示していたチェックの誤りは残る", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    h.view.dispatch({ type: "checkWaitReleased" });
    // When
    h.view.dispatch({ type: "captchaChecked", token: null });
    // Then
    expect(h.view.observedState.fieldErrors.captcha).toBe("incomplete");
  });
  it("失効したトークンでは送付せず、チェックの完了を待つ", async () => {
    // Given
    const h = setup();
    h.view.dispatch({ type: "captchaChecked", token: null });
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.view.observedState.awaitingCheck).toBe(true);
  });
  it("チェックを待つ間に、トークンが無いまま再び押しても、状態を変えない", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    const waiting = h.view.observedState;
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.view.observedState).toEqual(waiting);
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
  });
  it("待ちが解けた後に押すと、すぐには誤りを示さず、再び待つ", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    h.view.dispatch({ type: "checkWaitReleased" });
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      pending: "send",
      awaitingCheck: true,
      error: null,
    });
    expect(h.view.observedState.fieldErrors.captcha).toBeUndefined();
  });
  it("チェックを待つ間にトークンが届いた後にオフラインなら、送付せず待ちを解き、オフラインを示す", async () => {
    // Given
    const h = setup({ token: null });
    await h.procedure.sendCode({ email }, h.view);
    h.view.dispatch({ type: "captchaChecked", token: "late-check" });
    h.connectivity.goOffline();
    // When
    await h.procedure.sendCode({ email }, h.view);
    // Then
    expect(h.authenticator.sendCode).not.toHaveBeenCalled();
    expect(h.view.observedState).toMatchObject({
      error: "offline",
      pending: null,
      awaitingCheck: false,
    });
  });
  it("送付の実行中は、送付も確認も受け付けず、入力に不備があっても状態を変えない", async () => {
    // Given
    const h = setup();
    const response = Promise.withResolvers<CallResult>();
    h.authenticator.sendCode.mockReturnValue(response.promise);
    const first = h.procedure.sendCode({ email }, h.view);
    const running = h.view.observedState;
    // When
    await h.procedure.sendCode({ email: "" }, h.view);
    await h.procedure.verifyCode({ email, code: "" }, h.view);
    // Then
    expect(h.view.observedState).toEqual(running);
    expect(h.authenticator.sendCode).toHaveBeenCalledOnce();
    expect(h.authenticator.verifyCode).not.toHaveBeenCalled();
    response.resolve({ kind: "accepted" });
    await first;
  });
});

describe("コードの確認の判定と失敗", () => {
  it("コード未入力では確認せず、コード欄の入力不備を示す", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    // When
    await h.procedure.verifyCode({ email, code: "" }, h.view);
    // Then
    expect(h.authenticator.verifyCode).not.toHaveBeenCalled();
    expect(h.view.observedState.fieldErrors.code).toBe("required");
    expect(h.view.observedState.pending).toBeNull();
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });
  it("コードは未入力でなければ桁数や文字を問わず、検査せず認証サービスへ渡す", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    // When
    await h.procedure.verifyCode({ email, code: "1" }, h.view);
    // Then
    expect(h.authenticator.verifyCode).toHaveBeenCalledExactlyOnceWith({
      email,
      code: "1",
    });
    expect(h.view.observedState.fieldErrors.code).toBeUndefined();
  });
  it("コードの誤りと期限切れは、画面の失敗でなくコード欄の誤りにし、コード入力に留まる", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    h.authenticator.verifyCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "code_expired" },
    });
    // When
    await h.procedure.verifyCode({ email, code: "000000" }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      step: "code",
      pending: null,
      error: null,
      fieldErrors: { code: "expiredOrInvalid" },
    });
  });
  it("コード以外の確認の失敗は、コード欄の誤りにせず画面の失敗にする", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    h.authenticator.verifyCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "unreachable" },
    });
    // When
    await h.procedure.verifyCode({ email, code: "000000" }, h.view);
    // Then
    expect(h.view.observedState).toMatchObject({
      pending: null,
      error: "unreachable",
      fieldErrors: {},
    });
  });
});

describe("送付の拒否", () => {
  it.each(["rate_limited", "google_only_address"] as const)(
    "拒否(%s)は、メール入力に留まって理由を示し、待機を始めず、トークンを使い切る",
    async (kind) => {
      // Given
      const h = setup();
      h.authenticator.sendCode.mockResolvedValue({
        kind: "failed",
        failure: { kind },
      });
      // When
      await h.procedure.sendCode({ email }, h.view);
      // Then
      expect(h.view.observedState).toMatchObject({
        step: "email",
        pending: null,
        error: kind,
        captchaToken: null,
        resendCooldown: 0,
      });
    },
  );
});
