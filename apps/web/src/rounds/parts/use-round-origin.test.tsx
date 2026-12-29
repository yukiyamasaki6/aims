import { renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useRoundOrigin } from "./use-round-origin";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const urlFrom = (from: string) =>
  `/rounds/r-1?from=${encodeURIComponent(from)}`;

describe("useRoundOrigin", () => {
  it.each([
    [
      "点数一覧",
      urlFrom("/rounds/history?return=1"),
      "/rounds/history?return=1",
    ],
    ["チームの詳細", urlFrom("/teams/t1"), "/teams/t1"],
    ["指定なし", "/rounds/r-1", "/rounds"],
    ["外部のURL", urlFrom("https://evil.example/teams/t1"), "/rounds"],
    ["経路の表に無いパス", urlFrom("/rounds/a/b"), "/rounds"],
    ["以前の版の形", urlFrom("history"), "/rounds"],
  ])("遷移元が%sのURL(%s)では、戻り先は%sである", (_label, url, expected) => {
    // Given
    window.history.replaceState(null, "", url);

    // When
    const { result } = renderHook(() => useRoundOrigin());

    // Then
    expect(result.current).toBe(expected);
  });
});

describe("useRoundOrigin のサーバーの描画", () => {
  it("サーバーの描画では、URLに依らず戻り先をホームにする", () => {
    // Given
    window.history.replaceState(null, "", urlFrom("/teams/t1"));
    function Origin() {
      return <span>{useRoundOrigin()}</span>;
    }

    // When
    const html = renderToString(<Origin />);

    // Then
    expect(html).toContain("<span>/rounds</span>");
  });
});
