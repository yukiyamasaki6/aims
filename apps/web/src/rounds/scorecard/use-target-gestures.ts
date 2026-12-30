// 的の図の上の操作の共通部分。的入力と、分析のグルーピングの図が使う。
import { useCallback, useState } from "react";

// 要素の大きさ。描くためだけに使い、画面の点と着弾位置の対応は、事象のときの領域の矩形から求める。
export function useElementSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observe = useCallback((element: HTMLDivElement) => {
    // 大きさは余白と枠線を含む外形で測る。重ねたボタンの行は、下にも行の間と同じ余白(`py-2`)を持ち、隠れていない部分の上端は、ボタンの下端からその余白だけ下になる。
    // 付けたときに一度測り、最初に画面に出す時点で大きさを持たせる(ResizeObserverの最初の通知は、大きさ0のまま一度描いた後に届く)。
    const rect = element.getBoundingClientRect();
    setSize({ width: rect.width, height: rect.height });
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const [box] = entry.borderBoxSize;
        if (box) setSize({ width: box.inlineSize, height: box.blockSize });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { size, observe };
}

// SafariがタッチパッドのピンチでWheelEventの代わりに送る事象(標準でないため型を持たない)。`scale`は始まりからの倍率。
type GestureLikeEvent = Event & {
  scale: number;
  clientX: number;
  clientY: number;
};

export type TouchpadHandlers = {
  wheel(event: WheelEvent): void;
  gestureStart(event: GestureLikeEvent): void;
  gestureChange(event: GestureLikeEvent): void;
};

// タッチパッドの二本指の操作(ピンチと二本指のスクロール)を、ページの拡大・スクロールでなく的の拡大・移動にする。
// ブラウザはこれらをポインターの事象でなく、ホイールの事象(ピンチは`ctrlKey`付き)とSafariのジェスチャーの事象で送る。既定の動きを止めるため、受動的でない購読にする。
export function useTouchpadGestures(handlers: { current: TouchpadHandlers }) {
  return useCallback(
    (element: HTMLElement) => {
      const wheel = (event: WheelEvent) => handlers.current.wheel(event);
      const start = (event: Event) =>
        handlers.current.gestureStart(event as GestureLikeEvent);
      const change = (event: Event) =>
        handlers.current.gestureChange(event as GestureLikeEvent);
      const prevent = (event: Event) => event.preventDefault();
      element.addEventListener("wheel", wheel, { passive: false });
      element.addEventListener("gesturestart", start);
      element.addEventListener("gesturechange", change);
      element.addEventListener("gestureend", prevent);
      return () => {
        element.removeEventListener("wheel", wheel);
        element.removeEventListener("gesturestart", start);
        element.removeEventListener("gesturechange", change);
        element.removeEventListener("gestureend", prevent);
      };
    },
    [handlers],
  );
}

// ホイールの1行・1ページを画面上の長さ(px)にする。
export function wheelUnit(event: WheelEvent, pageHeight: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return pageHeight;
  return 1;
}

// タッチパッドのピンチの量(px)あたりの拡大の速さ。
export const WHEEL_ZOOM_RATE = 0.01;
