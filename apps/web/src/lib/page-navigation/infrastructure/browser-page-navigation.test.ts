import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserPageNavigation } from "./browser-page-navigation";

const originalLocation = window.location;

// location.assign・replace・reloadをjsdomで観測するため、今のlocationを写して差し替える。
function stubLocation(overrides: Partial<Location>) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...originalLocation, ...overrides },
  });
}

afterEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
  window.history.replaceState(null, "", "/");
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

  it("loadは、その経路のページ全体を履歴を積むlocation.assignで読み込む", () => {
    // Given
    const assign = vi.fn();
    stubLocation({ assign });

    // When
    createBrowserPageNavigation().load("/rounds/new");

    // Then
    expect(assign).toHaveBeenCalledExactlyOnceWith("/rounds/new");
  });

  it("loadReplacingは、その経路のページ全体を履歴を残さないlocation.replaceで読み込む", () => {
    // Given
    const assign = vi.fn();
    const replace = vi.fn();
    stubLocation({ assign, replace });

    // When
    createBrowserPageNavigation().loadReplacing("/signin");

    // Then
    expect(replace).toHaveBeenCalledExactlyOnceWith("/signin");
    expect(assign).not.toHaveBeenCalled();
  });

  it("reloadは、location.reloadで今の文書を読み込み直す", () => {
    // Given
    const reload = vi.fn();
    stubLocation({ reload });

    // When
    createBrowserPageNavigation().reload();

    // Then
    expect(reload).toHaveBeenCalledOnce();
  });

  it("hereは、パス、クエリ、ハッシュをつなげて返す", () => {
    // Given
    window.history.replaceState(null, "", "/rounds/new?a=1#settings/account");

    // When
    const here = createBrowserPageNavigation().here();

    // Then
    expect(here).toBe("/rounds/new?a=1#settings/account");
  });
});
