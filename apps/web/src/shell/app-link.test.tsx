import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppLink, AppLinkProvider } from ".";

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

function link() {
  return screen.getByRole("link", { name: "行き先" });
}

describe("AppLink", () => {
  it("押すと、ページの読み込みを止め、入口が渡した移動をその経路で1回呼ぶ", () => {
    // Given
    const follow = vi.fn();
    const onClick = vi.fn();
    render(
      <AppLinkProvider follow={follow}>
        <AppLink href="/teams" onClick={onClick}>
          行き先
        </AppLink>
      </AppLinkProvider>,
    );

    // When
    const notPrevented = fireEvent.click(link());

    // Then
    expect(notPrevented).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(follow).toHaveBeenCalledExactlyOnceWith("/teams", false);
  });

  it("表示中と同じパスでクエリだけが違うURLへは、履歴を置き換える移動を呼ぶ", () => {
    // Given
    window.history.replaceState(null, "", "/rounds/history?return=1");
    const follow = vi.fn();
    render(
      <AppLinkProvider follow={follow}>
        <AppLink href="/rounds/history">行き先</AppLink>
      </AppLinkProvider>,
    );

    // When
    fireEvent.click(link());

    // Then
    expect(follow).toHaveBeenCalledExactlyOnceWith("/rounds/history", true);
  });

  it("表示中とパスとクエリが同じURLへは、読み込みを止めるが移動しない", () => {
    // Given
    window.history.replaceState(null, "", "/teams?x=1#settings");
    const follow = vi.fn();
    const onClick = vi.fn();
    render(
      <AppLinkProvider follow={follow}>
        <AppLink href="/teams?x=1" onClick={onClick}>
          行き先
        </AppLink>
      </AppLinkProvider>,
    );

    // When
    const notPrevented = fireEvent.click(link());

    // Then
    expect(notPrevented).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(follow).not.toHaveBeenCalled();
  });

  it.each([["metaKey"], ["ctrlKey"], ["shiftKey"], ["altKey"]])(
    "%sつきの押下は、ブラウザに任せて移動しない",
    (key) => {
      // Given
      const follow = vi.fn();
      render(
        <AppLinkProvider follow={follow}>
          <AppLink href="/teams">行き先</AppLink>
        </AppLinkProvider>,
      );

      // When
      const notPrevented = fireEvent.click(link(), { [key]: true });

      // Then
      expect(notPrevented).toBe(true);
      expect(follow).not.toHaveBeenCalled();
    },
  );
});
