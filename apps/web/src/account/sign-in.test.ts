import { describe, expect, it } from "vitest";
import type { SessionReading } from "@/action";
import type { CodeVerification } from "@/session";
import { createAccountHarness } from "./account-test-helpers";
import {
  type EmailOtpEvent,
  type EmailOtpFlow,
  emailOtpReducer,
  initialEmailOtpFlow,
} from "./email-otp-flow";
import { screenHarness } from "./screen-view-test-helpers";

function setup(offline = false) {
  const h = createAccountHarness({ offline });
  const harness = screenHarness<EmailOtpFlow, EmailOtpEvent>(emailOtpReducer);
  const view = harness.viewOf({
    ...initialEmailOtpFlow,
    captchaToken: "check",
  });
  return {
    ...harness,
    view,
    authenticator: h.authenticator,
    loadReplacing: h.page.loadReplacing,
    procedure: h.account.signIn,
  };
}
const email = "archer@example.test";

describe("サインイン済みの利用者を先へ送る", () => {
  it.each([
    ["サインイン済み", { status: "authenticated", userId: "user-1" }],
    ["確かめられない(通信の失敗)", { status: "unknown" }],
  ] as const)("%sなら、遷移元の画面へ移る", async (_name, reading) => {
    // Given
    const h = setup();
    h.authenticator.readSession.mockResolvedValue(reading);

    // When
    await h.procedure.forwardSignedIn({ from: "/rounds/history" }, h.view);

    // Then
    expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith("/rounds/history");
  });

  it("サインインしていなければ、移らない", async () => {
    // Given
    const h = setup();
    h.authenticator.readSession.mockResolvedValue({
      status: "unauthenticated",
    });

    // When
    await h.procedure.forwardSignedIn({ from: null }, h.view);

    // Then
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });

  it("読み取りの間に画面を離れたら、移らない", async () => {
    // Given
    const h = setup();
    const reading = Promise.withResolvers<SessionReading>();
    h.authenticator.readSession.mockReturnValue(reading.promise);
    const running = h.procedure.forwardSignedIn({ from: null }, h.view);
    h.screen.mounted = false;

    // When
    reading.resolve({ status: "authenticated", userId: "user-1" });
    await running;

    // Then
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });
});

describe("ログインの入口", () => {
  it("確認の時点の遷移元が経路の規則で拒否される値(外部のURL)なら、確認後にホームへ移る", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    // When
    await h.procedure.verifyCode(
      { email, code: "123456", from: "https://external.example" },
      h.view,
    );
    // Then
    expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith("/rounds");
  });
});

describe("サインインの手続き", () => {
  it("コードを送付して確認すると、遷移元へ移り、確認の実行中のままにする", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    // When
    await h.procedure.verifyCode(
      { email, code: "123456", from: "/rounds/history" },
      h.view,
    );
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
  it("確認の失敗(rate_limited)を成功にせず、コード入力の段階で理由を示す", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    h.authenticator.verifyCode.mockResolvedValue({
      kind: "failed",
      failure: { kind: "rate_limited" },
    });
    // When
    await h.procedure.verifyCode({ email, code: "123456", from: null }, h.view);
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
    await h.procedure.verifyCode({ email, code: "000000", from: null }, h.view);
    // When
    await h.procedure.verifyCode({ email, code: "123456", from: null }, h.view);
    // Then
    expect(h.loadReplacing).toHaveBeenCalledOnce();
    expect(h.view.observedState.error).toBeNull();
  });
  it("離脱後の確認成功で遷移しない", async () => {
    // Given
    const h = setup();
    await h.procedure.sendCode({ email }, h.view);
    const response = Promise.withResolvers<CodeVerification>();
    h.authenticator.verifyCode.mockReturnValue(response.promise);
    const running = h.procedure.verifyCode(
      { email, code: "123456", from: null },
      h.view,
    );
    h.screen.mounted = false;
    // When
    response.resolve({ kind: "verified" });
    await running;
    // Then
    expect(h.loadReplacing).not.toHaveBeenCalled();
  });
  it("オフラインでは送付もチェック待機も開始しない", async () => {
    // Given
    const h = setup(true);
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
  const first = h.procedure.verifyCode(
    { email, code: "123456", from: null },
    h.view,
  );
  // When
  await h.procedure.verifyCode({ email, code: "123456", from: null }, h.view);
  await h.procedure.sendCode({ email }, h.view);
  response.resolve({ kind: "verified" });
  await first;
  // Then
  expect(h.authenticator.verifyCode).toHaveBeenCalledOnce();
  expect(h.authenticator.sendCode).toHaveBeenCalledOnce();
  expect(h.loadReplacing).toHaveBeenCalledOnce();
});
