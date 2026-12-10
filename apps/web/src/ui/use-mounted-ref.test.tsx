import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useMountedRef } from ".";

describe("useMountedRef", () => {
  it("マウント中は真を持つ", () => {
    // Given

    // When
    const { result } = renderHook(() => useMountedRef());

    // Then
    expect(result.current.current).toBe(true);
  });

  it("アンマウントすると偽になる", () => {
    // Given
    const { result, unmount } = renderHook(() => useMountedRef());
    const ref = result.current;

    // When
    unmount();

    // Then
    expect(ref.current).toBe(false);
  });
});
