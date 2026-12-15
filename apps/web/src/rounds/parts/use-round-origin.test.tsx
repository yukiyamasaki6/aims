import { renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { roundPath } from "@/routes";
import { useRoundOrigin } from "./use-round-origin";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("useRoundOrigin", () => {
  it.each([
    ["/rounds/r-1?from=history", "history"],
    ["/rounds/r-1", "home"],
    [roundPath("r-1", "history"), "history"],
    ["/rounds/r-1?from=other", "home"],
    ["/rounds/r-1?other=1", "home"],
    ["/rounds/r-1?from=History", "home"],
    ["/rounds/r-1?from=%20history", "home"],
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
});
