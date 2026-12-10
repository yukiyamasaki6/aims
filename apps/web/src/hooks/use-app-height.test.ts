import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/lib/viewport/fake-viewport-test-helpers";
import { useAppHeight } from "./use-app-height";

const root = document.documentElement.style;

function appHeight() {
  return root.getPropertyValue("--app-height");
}

let viewport: FakeViewport;

beforeEach(() => {
  root.setProperty("--app-height", "100dvh");
});

afterEach(() => {
  viewport.restore();
});

describe("スタンドアロンでvirtualKeyboardがある環境", () => {
  const standalone = { standalone: true, virtualKeyboard: true };

  it("開くと、innerHeightをpxで書く", () => {
    // Given
    viewport = installFakeViewport({ ...standalone, innerHeight: 640 });

    // When
    renderHook(() => useAppHeight());

    // Then
    expect(appHeight()).toBe("640px");
  });

  it("windowのresizeで、innerHeightが変わっていれば更新する", () => {
    // Given
    viewport = installFakeViewport({ ...standalone, innerHeight: 700 });
    renderHook(() => useAppHeight());

    // When
    act(() => {
      viewport.setInnerHeight(450);
      window.dispatchEvent(new Event("resize"));
    });

    // Then
    expect(appHeight()).toBe("450px");
  });

  it("アンマウントで全ての購読を外し、以後は書かない", () => {
    // Given
    viewport = installFakeViewport({
      ...standalone,
      innerHeight: 700,
    });
    const { unmount } = renderHook(() => useAppHeight());
    const whileMounted = viewport.subscriptions();

    // When
    unmount();
    viewport.setInnerHeight(300);
    window.dispatchEvent(new Event("resize"));

    // Then
    expect(whileMounted).toBe(1);
    expect(viewport.subscriptions()).toBe(0);
    expect(appHeight()).toBe("700px");
  });
});

describe("補償が動かない環境", () => {
  it.each([
    ["ブラウザのタブ", { standalone: false, virtualKeyboard: true }],
    [
      "virtualKeyboardが無い(iOS相当)スタンドアロン",
      { standalone: true, virtualKeyboard: false },
    ],
  ])(
    "%sでは、値を書かず、何も購読せず、既定の高さのままにする",
    (_, options) => {
      // Given
      viewport = installFakeViewport({
        ...options,
        innerHeight: 500,
      });

      // When
      renderHook(() => useAppHeight());

      // Then
      expect(appHeight()).toBe("100dvh");
      expect(viewport.subscriptions()).toBe(0);
    },
  );
});
