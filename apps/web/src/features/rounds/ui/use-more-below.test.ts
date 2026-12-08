import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useMoreBelow } from "./use-more-below";

describe("useMoreBelow", () => {
  it("領域が無ければ観測せず、後始末も返さない", () => {
    // Given
    const { result } = renderHook(() => useMoreBelow());

    // When
    const cleanup = result.current.ref(null);

    // Then
    expect(cleanup).toBeUndefined();
    expect(result.current.moreBelow).toBe(false);
  });
});
