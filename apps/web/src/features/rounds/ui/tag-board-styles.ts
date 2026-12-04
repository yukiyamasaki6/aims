// 射手の表と「共有中」の列に共通の外観と、行の位置と大きさをそろえる指定。
// それぞれは、固定した高さ48pxの左寄りの見出しと、その下で画面の下端まで伸びる角丸の枠である。2つの枠は同じ幅で、中身だけを囲み、線を引かない高さ40pxの行を枠の上端から隙間なく並べて、行の中央に高さ32pxのタグを置く。

export const COLUMN_CLASS = "flex h-full min-h-0 min-w-0 flex-1 flex-col";
export const FRAME_CLASS =
  "flex min-h-0 flex-1 flex-col overflow-clip rounded-xl border";
export const HEADING_CLASS = "h-12 shrink-0 font-semibold text-sm";
// 射手の表と「共有中」の列を並べる幅。偶数pxに切り下げ、2つの列の幅を、端数なく同じにする。
export const BOARD_WIDTH_CLASS = "w-[round(down,100%,2px)]";
// 射手の表のマス。タグは番号の列(24px)に続けて置き、右に8pxを空ける。
export const CELL_CLASS = "p-0 font-normal";
export const CELL_BODY_CLASS = "flex h-10 items-center pr-2";
// 置き先(射手の行と、「共有中」の列の枠。見出しを含まない)の上にタグがあるときの強調。背景の色だけを変え、枠の線は変えない。
export const OVER_CLASS = "bg-muted";
// 「共有中」の並びの行。左右の余白は、射手の表の番号の列と右の余白の合計(32px)の半分ずつで、タグの幅がそろう。
export const ROW_CLASS = "flex h-10 items-center px-4";
// タグの右端の図柄の場所。16pxの図柄の右に8pxを空ける。「×」と六点の図柄の中心は同じ位置になる。
export const TAG_ICON_SLOT_CLASS = "w-6 shrink-0";

// 表と並びの、見出しの下でそれぞれ縦にスクロールする領域。置き先の判定は、この領域の見えている範囲に限る。
// 幅をそろえるため、スクロールバーは出さない。読み上げ専用の文字(位置の指定を持つ)が領域の外に広がらないように、位置の基準にする。
export const SCROLL_AREA_PROPS = {
  "data-scroll-area": true,
  className: "relative min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]",
} as const;
export const SCROLL_AREA_SELECTOR = "[data-scroll-area]";

// タグの外形。幅は名前の長さによらず、置いた行の幅いっぱいである。
export const TAG_CLASS =
  "flex h-8 w-full min-w-0 items-center rounded-lg border bg-card text-card-foreground text-sm";
