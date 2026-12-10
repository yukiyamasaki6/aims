import { renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useRoundOrigin } from "./use-round-origin";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("useRoundOrigin", () => {
  it.each([
    ["/rounds/r-1?from=history", "history"],
    ["/rounds/r-1", "home"],
    ["/rounds/r-1?from=other", "home"],
  ] as const)("今のURLが%sなら、遷移元は%sである", (url, expected) => {
    // Given
    window.history.replaceState(null, "", url);

    // When
    const { result } = renderHook(() => useRoundOrigin());

    // Then
    expect(result.current).toBe(expected);
  });
});

describe("useRoundOrigin のサーバーの描画", () => {
  it("サーバーの描画では、URLに依らず遷移元をホームにする", () => {
    // Given
    window.history.replaceState(null, "", "/rounds/r-1?from=history");
    function Origin() {
      return <span>{useRoundOrigin()}</span>;
    }

    // When
    const html = renderToString(<Origin />);

    // Then
    expect(html).toContain("home");
  });

  it("取り除いても、購読の後始末で投げない", () => {
    // Given
    const { unmount } = renderHook(() => useRoundOrigin());

    // When
    const call = () => unmount();

    // Then
    expect(call).not.toThrow();
  });
});
