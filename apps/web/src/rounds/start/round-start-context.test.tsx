import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useRoundStart } from "./round-start-context";

describe("useRoundStart", () => {
  it("提供の部品が無ければ、投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useRoundStart());

    // Then
    expect(call).toThrow("RoundStartProvider がありません。");
  });
});
