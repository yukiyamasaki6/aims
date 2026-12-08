import type { ReactNode } from "react";
import { SCROLL_AREA_PROPS } from "./tag-board-styles";
import { useMoreBelow } from "./use-more-below";

// 「共有中」の並びのスクロール領域。下に続きがある間は、下端をぼかす。
// ぼかしは領域の中の下端に張り付けて高さを打ち消し(スクロールの量を変えない)、操作を下へ通す。
export function TagScrollArea({
  testId,
  children,
}: {
  // ぼかしのテストID。
  testId: string;
  children: ReactNode;
}) {
  const { moreBelow, ref, onScroll } = useMoreBelow();
  return (
    <div {...SCROLL_AREA_PROPS} ref={ref} onScroll={onScroll}>
      {children}
      {moreBelow && (
        <div
          aria-hidden="true"
          data-testid={testId}
          className="pointer-events-none sticky bottom-0 -mt-6 h-6 bg-linear-to-t from-card to-transparent"
        />
      )}
    </div>
  );
}
