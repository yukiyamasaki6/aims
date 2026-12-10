import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import type { CallResult } from "./call-result";
import { deliverCode, tickResendCooldown } from "./email-otp";

const email = "archer@example.test";

describe("共通の送付(deliverCode)", () => {
  const request = { email, captchaToken: "check", shouldCreateUser: false };
  function deliverySetup(result: CallResult) {
    const authenticator = { sendCode: vi.fn(async () => result) };
    const view = { dispatch: vi.fn(), resetCheck: vi.fn() };
    return { authenticator, view };
  }
  it("受理されると、依頼を送り、渡された成功の出来事を反映してチェックをやり直し", async () => {
    // Given
    const { authenticator, view } = deliverySetup({ kind: "accepted" });
    // When
    await deliverCode(authenticator, view, request, { type: "codeSent" });
    // Then
    expect(authenticator.sendCode).toHaveBeenCalledExactlyOnceWith(request);
    expect(view.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "codeSent" });
    expect(view.resetCheck).toHaveBeenCalledTimes(1);
  });
  it("拒否されると、その失敗を拒否の出来事で反映してチェックをやり直し", async () => {
    // Given
    const { authenticator, view } = deliverySetup({
      kind: "failed",
      failure: { kind: "rate_limited" },
    });
    // When
    await deliverCode(authenticator, view, request, { type: "codeSent" });
    // Then
    expect(view.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "refused",
      failure: { kind: "rate_limited" },
    });
    expect(view.resetCheck).toHaveBeenCalledTimes(1);
  });
});

describe("共通の再送待機の計時(tickResendCooldown)", () => {
  it("1秒の1ms前は通知せず、1秒で残り秒数を進める出来事を1回送る", () => {
    // Given
    const clock = createManualClock();
    const dispatch = vi.fn();
    tickResendCooldown(clock)(dispatch);
    clock.advance(999);
    const before = dispatch.mock.calls.length;
    // When
    clock.advance(1);
    clock.advance(1000);
    // Then
    expect(before).toBe(0);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "cooldownTicked",
    });
  });
  it("予約を取り消すと、1秒が過ぎても通知しない", () => {
    // Given
    const clock = createManualClock();
    const dispatch = vi.fn();
    const cancel = tickResendCooldown(clock)(dispatch);
    // When
    cancel();
    clock.advance(1000);
    // Then
    expect(dispatch).not.toHaveBeenCalled();
  });
});
