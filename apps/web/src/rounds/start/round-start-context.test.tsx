import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RoundStartProvider, useRoundStart } from "./round-start-context";

describe("useRoundStart", () => {
  it("提供の部品の内側では、渡した開始の手続きを返す", () => {
    // Given
    const start = { start: vi.fn(), whenOnline: vi.fn() };

    // When
    const { result } = renderHook(() => useRoundStart(), {
      wrapper: ({ children }) => (
        <RoundStartProvider start={start}>{children}</RoundStartProvider>
      ),
    });

    // Then
    expect(result.current).toBe(start);
  });

  it("提供の部品が無ければ、投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useRoundStart());

    // Then
    expect(call).toThrow("RoundStartProvider がありません。");
  });
});
