import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useReference } from "./reference-context";

describe("useReference", () => {
  it("提供が無いとき、useReferenceは投げる", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const call = () => renderHook(() => useReference());

    // Then
    expect(call).toThrow("ReferenceProvider がありません。");
  });
});
