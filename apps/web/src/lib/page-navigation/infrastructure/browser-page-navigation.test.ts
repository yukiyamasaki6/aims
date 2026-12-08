import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserPageNavigation } from "./browser-page-navigation";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("createBrowserPageNavigation", () => {
  it("goは、その経路の履歴を積む", () => {
    // Given
    window.history.replaceState(null, "", "/rounds");
    const before = window.history.length;

    // When
    createBrowserPageNavigation().go("/rounds/abc");

    // Then
    expect(window.location.pathname).toBe("/rounds/abc");
    expect(window.history.length).toBe(before + 1);
  });

  it("replaceは、今の履歴をその経路に置き換え、履歴を積まない", () => {
    // Given
    window.history.replaceState(null, "", "/rounds/abc");
    const before = window.history.length;

    // When
    createBrowserPageNavigation().replace("/rounds?from=x");

    // Then
    expect(window.location.pathname + window.location.search).toBe(
      "/rounds?from=x",
    );
    expect(window.history.length).toBe(before);
  });

  it("loadは、その経路のページ全体を読み込む", () => {
    // Given
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });

    // When
    createBrowserPageNavigation().load("/rounds/new");

    // Then
    expect(assign).toHaveBeenCalledExactlyOnceWith("/rounds/new");
  });
});
