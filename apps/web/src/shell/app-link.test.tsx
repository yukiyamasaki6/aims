import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppLink, AppLinkProvider } from ".";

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
    expect(follow).toHaveBeenCalledExactlyOnceWith("/teams");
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
