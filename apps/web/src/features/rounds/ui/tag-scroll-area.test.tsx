import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TagScrollArea } from "./tag-scroll-area";

// jsdomはレイアウトを計算せず、ResizeObserverも持たない。観測の通知を手で送れる差し替えにする。
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(readonly callback: () => void) {
    FakeResizeObserver.instances.push(this);
  }
  observe(element: Element) {
    this.observed.push(element);
  }
  disconnect() {
    this.disconnected = true;
  }
}

const FADE = "fade";

function renderArea() {
  const view = render(
    <TagScrollArea testId={FADE}>
      <div data-testid="content" />
    </TagScrollArea>,
  );
  const area = screen.getByTestId("content").parentElement as HTMLElement;
  return { ...view, area };
}

// jsdomはスクロールの量を測らないため、領域の高さ・内容の高さ・スクロール位置を与える。
function stubScroll(
  area: HTMLElement,
  size: { scrollHeight: number; clientHeight: number; scrollTop: number },
) {
  for (const [key, value] of Object.entries(size)) {
    Object.defineProperty(area, key, { configurable: true, value });
  }
}

function notifyResize() {
  act(() => {
    for (const observer of FakeResizeObserver.instances) observer.callback();
  });
}

const fade = () => screen.queryByTestId(FADE);

afterEach(() => {
  vi.unstubAllGlobals();
  FakeResizeObserver.instances = [];
});

describe("TagScrollArea", () => {
  describe("下端のぼかし", () => {
    it("見えている範囲の下の残りが1pxを超えるとぼかし、1px以下ならぼかさない", () => {
      // Given
      vi.stubGlobal("ResizeObserver", FakeResizeObserver);
      const { area } = renderArea();

      // When
      stubScroll(area, {
        scrollHeight: 302,
        clientHeight: 200,
        scrollTop: 100,
      });
      notifyResize();
      const overLimit = fade() !== null;
      stubScroll(area, {
        scrollHeight: 301,
        clientHeight: 200,
        scrollTop: 100,
      });
      notifyResize();
      const atLimit = fade() !== null;

      // Then
      expect(overLimit).toBe(true);
      expect(atLimit).toBe(false);
    });

    it("続きがある状態から最下部までスクロールすると、ぼかしを消す", () => {
      // Given
      vi.stubGlobal("ResizeObserver", FakeResizeObserver);
      const { area } = renderArea();
      stubScroll(area, { scrollHeight: 400, clientHeight: 200, scrollTop: 0 });
      notifyResize();
      expect(fade()).toBeInTheDocument();

      // When
      stubScroll(area, {
        scrollHeight: 400,
        clientHeight: 200,
        scrollTop: 200,
      });
      fireEvent.scroll(area);

      // Then
      expect(fade()).toBeNull();
    });

    it("最下部から上へスクロールすると、ぼかしを出す", () => {
      // Given
      vi.stubGlobal("ResizeObserver", FakeResizeObserver);
      const { area } = renderArea();
      stubScroll(area, {
        scrollHeight: 400,
        clientHeight: 200,
        scrollTop: 200,
      });
      notifyResize();
      expect(fade()).toBeNull();

      // When
      stubScroll(area, { scrollHeight: 400, clientHeight: 200, scrollTop: 50 });
      fireEvent.scroll(area);

      // Then
      expect(fade()).toBeInTheDocument();
    });

    it("内容が増えて続きができたことを大きさの変化で知ると、ぼかしを出す", () => {
      // Given
      vi.stubGlobal("ResizeObserver", FakeResizeObserver);
      const { area } = renderArea();
      stubScroll(area, { scrollHeight: 200, clientHeight: 200, scrollTop: 0 });
      notifyResize();
      expect(fade()).toBeNull();

      // When
      stubScroll(area, { scrollHeight: 320, clientHeight: 200, scrollTop: 0 });
      notifyResize();

      // Then
      expect(fade()).toBeInTheDocument();
    });
  });

  describe("置き先の強調", () => {
    it("領域の全体を置き先として強調している間だけ、ぼかしを強調の背景の色へ合わせる", () => {
      // Given
      vi.stubGlobal("ResizeObserver", FakeResizeObserver);
      const { area, rerender } = renderArea();
      stubScroll(area, { scrollHeight: 400, clientHeight: 200, scrollTop: 0 });
      notifyResize();
      const normal = fade()?.className;

      // When
      rerender(
        <TagScrollArea highlighted testId={FADE}>
          <div data-testid="content" />
        </TagScrollArea>,
      );

      // Then
      expect(normal).toContain("from-card");
      expect(fade()).toHaveClass("from-muted");
      expect(fade()).not.toHaveClass("from-card");
    });
  });

  describe("大きさの観測", () => {
    it("領域とその時点の中身の大きさを観測し、取り外すと観測をやめる", () => {
      // Given
      vi.stubGlobal("ResizeObserver", FakeResizeObserver);
      const { area, unmount } = renderArea();
      const content = screen.getByTestId("content");
      const observer = FakeResizeObserver.instances[0];

      // When
      unmount();

      // Then
      expect(observer.observed).toEqual([area, content]);
      expect(observer.disconnected).toBe(true);
    });
  });
});
