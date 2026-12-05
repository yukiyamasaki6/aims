import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SCROLL_AREA_PROPS } from "./tag-board-styles";
import { useMoreBelow } from "./use-more-below";

// 射手の表と「共有中」の並びのスクロール領域。下に続きがある間は、下端をぼかす。
// ぼかしは領域の中の下端に張り付けて高さを打ち消し(スクロールの量を変えない)、操作を下のタグへ通す。
// `highlighted`は、領域の全体を置き先として強調している間で、強調の背景の色へぼかす。
export function TagScrollArea({
  highlighted = false,
  testId,
  children,
}: {
  highlighted?: boolean;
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
          className={cn(
            "pointer-events-none sticky bottom-0 -mt-6 h-6 bg-linear-to-t to-transparent",
            highlighted ? "from-muted" : "from-card",
          )}
        />
      )}
    </div>
  );
}
