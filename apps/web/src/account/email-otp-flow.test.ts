import { describe, expect, it } from "vitest";
import {
  beginSendCode,
  beginVerifyCode,
  type EmailOtpFlow,
  emailOtpReducer,
  initialEmailOtpFlow,
} from "./email-otp-flow";

const checked: EmailOtpFlow = { ...initialEmailOtpFlow, captchaToken: "check" };
const email = "archer@example.test";

describe("メールOTPの判断", () => {
  it("送付後はコード入力へ進み60秒待機する", () => {
    // Given
    const sending = beginSendCode(checked, { email, offline: false }).state;
    // When
    const next = emailOtpReducer(sending, { type: "codeSent" });
    // Then
    expect(next).toMatchObject({
      step: "code",
      pending: null,
      captchaToken: null,
      resendCooldown: 60,
      generation: sending.generation + 1,
    });
  });
  it("メール入力へ戻ると、コード入力の失敗を消し、再送待機は保持する", () => {
    // Given
    const sent: EmailOtpFlow = {
      ...checked,
      step: "code",
      resendCooldown: 20,
      error: "unreachable",
      fieldErrors: { code: "expiredOrInvalid" },
    };
    // When
    const next = emailOtpReducer(sent, { type: "emailStepReturned" });
    // Then
    expect(next).toMatchObject({
      step: "email",
      resendCooldown: 20,
      captchaToken: null,
      error: null,
      fieldErrors: {},
    });
  });
  it("待機秒数は0より小さくならない", () => {
    // Given
    // When
    const next = emailOtpReducer(initialEmailOtpFlow, {
      type: "cooldownTicked",
    });
    // Then
    expect(next.resendCooldown).toBe(0);
  });
  it.each(["", "bad-address"])(
    "メール不備%sをオフラインとチェック待ちより先に返す",
    (input) => {
      // Given
      // When
      const next = beginSendCode(initialEmailOtpFlow, {
        email: input,
        offline: true,
      });
      // Then
      expect(next.request).toBeNull();
      expect(next.state.fieldErrors.email).toBeDefined();
      expect(next.state.error).toBeNull();
      expect(next.state.pending).toBeNull();
    },
  );
  it("オフラインではチェック待ちにせずトークンを保つ", () => {
    // Given
    // When
    const next = beginSendCode(checked, { email, offline: true });
    // Then
    expect(next.request).toBeNull();
    expect(next.state).toMatchObject({
      error: "offline",
      captchaToken: "check",
      pending: null,
    });
  });
  it("未完了のチェックを待ち、到着後に送信を再開する", () => {
    // Given
    const waiting = beginSendCode(initialEmailOtpFlow, {
      email,
      offline: false,
    }).state;
    const ready = emailOtpReducer(waiting, {
      type: "captchaChecked",
      token: "new-check",
    });
    // When
    const next = beginSendCode(ready, { email, offline: false });
    // Then
    expect(waiting).toMatchObject({ pending: "send", awaitingCheck: true });
    expect(next.request).toEqual({ email, captchaToken: "new-check" });
    expect(next.state.awaitingCheck).toBe(false);
  });
  it("チェックを待つ間に待ちが解けると、送付の実行中をやめ、チェックの誤りを示す", () => {
    // Given
    const waiting = beginSendCode(initialEmailOtpFlow, {
      email,
      offline: false,
    }).state;
    // When
    const next = emailOtpReducer(waiting, { type: "checkWaitReleased" });
    // Then
    expect(next).toMatchObject({ pending: null, awaitingCheck: false });
    expect(next.fieldErrors.captcha).toBe("incomplete");
  });
  it.each(["send", "verify"] as const)(
    "%s中は送付・確認・戻るを受け付けない",
    (pending) => {
      // Given
      const running = { ...checked, pending };
      // When
      const send = beginSendCode(running, { email: "", offline: true });
      const verify = beginVerifyCode(running, {
        email,
        code: "",
        offline: true,
      });
      const back = emailOtpReducer(running, { type: "emailStepReturned" });
      // Then
      expect(send).toEqual({ state: running, request: null });
      expect(verify).toEqual({ state: running, request: null });
      expect(back).toBe(running);
    },
  );
  it("コード未入力では確認せず入力不備を示す", () => {
    // Given
    // When
    const next = beginVerifyCode(initialEmailOtpFlow, {
      email,
      code: "",
      offline: false,
    });
    // Then
    expect(next.request).toBeNull();
    expect(next.state.fieldErrors.code).toBeDefined();
  });
  it("入力済みコードはCAPTCHAなしでAuthへ渡す", () => {
    // Given
    // When
    const next = beginVerifyCode(initialEmailOtpFlow, {
      email,
      code: "123456",
      offline: false,
    });
    // Then
    expect(next.request).toEqual({ email, code: "123456" });
    expect(next.state.pending).toBe("verify");
  });
  it("送付拒否は待機起点を作らずトークンを消費する", () => {
    // Given
    // When
    const next = emailOtpReducer(checked, {
      type: "refused",
      failure: { kind: "rate_limited" },
    });
    // Then
    expect(next).toMatchObject({
      step: "email",
      pending: null,
      error: "rate_limited",
      captchaToken: null,
      resendCooldown: 0,
    });
  });
  it("Googleにだけ残るアドレスの送付拒否は、メール入力に留まり、案内の理由を載せ、再送待機を始めず、コード入力へ進まない", () => {
    // Given
    const sending = beginSendCode(checked, { email, offline: false }).state;

    // When
    const next = emailOtpReducer(sending, {
      type: "refused",
      failure: { kind: "google_only_address" },
    });

    // Then
    expect(next).toMatchObject({
      step: "email",
      pending: null,
      error: "google_only_address",
      captchaToken: null,
      resendCooldown: 0,
    });
  });
  it("コードの誤りと期限切れは、画面の失敗でなくコード欄の誤りにする", () => {
    // Given
    const verifying = beginVerifyCode(
      { ...initialEmailOtpFlow, step: "code" },
      { email, code: "000000", offline: false },
    ).state;

    // When
    const next = emailOtpReducer(verifying, {
      type: "failed",
      failure: { kind: "code_expired" },
    });

    // Then
    expect(next).toMatchObject({
      pending: null,
      error: null,
      fieldErrors: { code: "expiredOrInvalid" },
    });
  });
  it("コード以外の確認の失敗は、画面の失敗にする", () => {
    // Given
    const verifying = beginVerifyCode(
      { ...initialEmailOtpFlow, step: "code" },
      { email, code: "000000", offline: false },
    ).state;

    // When
    const next = emailOtpReducer(verifying, {
      type: "failed",
      failure: { kind: "unreachable" },
    });

    // Then
    expect(next).toMatchObject({
      pending: null,
      error: "unreachable",
      fieldErrors: {},
    });
  });
});
