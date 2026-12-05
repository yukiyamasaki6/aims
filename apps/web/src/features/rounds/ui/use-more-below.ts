import { type UIEvent, useCallback, useState } from "react";

// 端数の出る拡大率で、最下部でも残りが0にならない分の許容。
const END_TOLERANCE = 1;

// 縦にスクロールする領域の、見えている範囲の下に続きがあるか。`ref`と`onScroll`を領域に渡す。
// 領域と、その時点の子の大きさの変化(開いた直後の測定を含む)と、スクロールで測り直す。
export function useMoreBelow() {
  const [moreBelow, setMoreBelow] = useState(false);
  const measure = useCallback((area: Element) => {
    const rest = area.scrollHeight - area.scrollTop - area.clientHeight;
    setMoreBelow(rest > END_TOLERANCE);
  }, []);
  const ref = useCallback(
    (area: HTMLElement | null) => {
      if (!area || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => measure(area));
      for (const element of [area, ...area.children]) observer.observe(element);
      return () => observer.disconnect();
    },
    [measure],
  );
  const onScroll = useCallback(
    (event: UIEvent<HTMLElement>) => measure(event.currentTarget),
    [measure],
  );
  return { moreBelow, ref, onScroll };
}
