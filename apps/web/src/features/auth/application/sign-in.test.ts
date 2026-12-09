import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import {
  type EmailOtpEvent,
  type EmailOtpFlow,
  emailOtpReducer,
  initialEmailOtpFlow,
} from "../domain/email-otp-flow";
import type { CallResult } from "./call-result";
import type { CodeVerification } from "./email-otp";
import { screenHarness } from "./screen-view-test-helpers";
import { createSignIn } from "./sign-in";

function setup(offline = false) {
  const authenticator = {
    sendCode: vi.fn(async (): Promise<CallResult> => ({ kind: "accepted" })),
    verifyCode: vi.fn(
      async (): Promise<CodeVerification> => ({ kind: "verified" }),
    ),
  };
  const { pageNavigation, loadReplacing } = createFakePageNavigation();
  const procedure = createSignIn({
    authenticator,
    clock: createManualClock(),
    connectivity: createFakeConnectivity(offline),
    pageNavigation,
  });
  const harness = screenHarness<EmailOtpFlow, EmailOtpEvent>(emailOtpReducer);
  const view = harness.viewOf({
    ...initialEmailOtpFlow,
    captchaToken: "check",
  });
  return { ...harness, view, authenticator, loadReplacing, procedure };
}
const email = "archer@example.test";

describe("ログインの入口", () => {
  it.each([
    [null, "/rounds"],
    ["/rounds/history", "/rounds/history"],
    ["https://external.example", "/rounds"],
    ["//external.example", "/rounds"],
  ])(
    "確認の時点の遷移元%sから、確認後に%sへ移る",
    async (from, destination) => {
      // Given
      const h = setup();
      await h.procedure.sendCode({ email }, h.view);
      // When
      await h.procedure.verifyCode({ email, code: "123456", from }, h.view);
      // Then
      expect(h.loadReplacing).toHaveBeenCalledExactlyOnceWith(destination);
    },
  );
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
  it("送付時の二重押下でIOを重複させない", async () => {
    // Given
    const h = setup();
    // When
    await Promise.all([
      h.procedure.sendCode({ email }, h.view),
      h.procedure.sendCode({ email }, h.view),
    ]);
    // Then
    expect(h.authenticator.sendCode).toHaveBeenCalledOnce();
  });
  it.each(["rate_limited", "unreachable", "other"] as const)(
    "確認の%sを成功にしない",
    async (kind) => {
      // Given
      const h = setup();
      await h.procedure.sendCode({ email }, h.view);
      h.authenticator.verifyCode.mockResolvedValue({
        kind: "failed",
        failure: { kind },
      });
      // When
      await h.procedure.verifyCode(
        { email, code: "123456", from: null },
        h.view,
      );
      // Then
      expect(h.view.observedState).toMatchObject({
        step: "code",
        pending: null,
        error: kind,
      });
      expect(h.loadReplacing).not.toHaveBeenCalled();
    },
  );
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
