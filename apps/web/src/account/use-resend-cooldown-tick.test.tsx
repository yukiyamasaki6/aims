import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useResendCooldownTick } from "./use-resend-cooldown-tick";

describe("useResendCooldownTick", () => {
  it("再送待機が0のとき、計時を予約しない", () => {
    // Given
    const tick = vi.fn(() => () => {});
    const dispatch = vi.fn();

    // When
    renderHook(() => useResendCooldownTick(0, tick, dispatch));

    // Then
    expect(tick).not.toHaveBeenCalled();
  });

  it("再送待機が残っているとき、渡されたdispatchで計時を予約する", () => {
    // Given
    const tick = vi.fn(() => () => {});
    const dispatch = vi.fn();

    // When
    renderHook(() => useResendCooldownTick(60, tick, dispatch));

    // Then
    expect(tick).toHaveBeenCalledExactlyOnceWith(dispatch);
  });

  it("残り秒数が進むと、前の予約を取り消して次の1秒を予約する", () => {
    // Given
    const cancel = vi.fn();
    const tick = vi.fn(() => cancel);
    const dispatch = vi.fn();
    const { rerender } = renderHook(
      ({ seconds }) => useResendCooldownTick(seconds, tick, dispatch),
      { initialProps: { seconds: 60 } },
    );

    // When
    rerender({ seconds: 59 });

    // Then
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it("残り秒数が0になると、予約を取り消して次を予約しない", () => {
    // Given
    const cancel = vi.fn();
    const tick = vi.fn(() => cancel);
    const dispatch = vi.fn();
    const { rerender } = renderHook(
      ({ seconds }) => useResendCooldownTick(seconds, tick, dispatch),
      { initialProps: { seconds: 1 } },
    );

    // When
    rerender({ seconds: 0 });

    // Then
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("離脱すると、予約を取り消す", () => {
    // Given
    const cancel = vi.fn();
    const tick = vi.fn(() => cancel);
    const { unmount } = renderHook(() =>
      useResendCooldownTick(60, tick, vi.fn()),
    );

    // When
    unmount();

    // Then
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
