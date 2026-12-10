import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useHydrated } from ".";

describe("useHydrated", () => {
  it("最初の描画ではfalseで、マウントの後にtrueになる", () => {
    // Given
    const seen: boolean[] = [];

    // When
    renderHook(() => {
      const hydrated = useHydrated();
      seen.push(hydrated);
      return hydrated;
    });

    // Then
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
  });
});
