// 射手の表と「共有中」の列に共通の外観と、行の位置と大きさをそろえる指定。
// それぞれは、固定した高さ32pxの左寄りの見出しと、その下の囲み線の無い領域である。2つの領域は同じ幅で、線を引かない高さ40pxの行を領域の上端から隙間なく並べる。

export const COLUMN_CLASS = "flex h-full min-h-0 min-w-0 flex-1 flex-col";
export const FRAME_CLASS =
  "flex min-h-0 flex-1 flex-col overflow-clip rounded-xl";
export const HEADING_CLASS = "h-8 shrink-0 font-semibold text-sm";
// 射手の表のマス。選択欄は番号の列(24px)に続けて置き、右に8pxを空ける。
export const CELL_CLASS = "p-0 font-normal";
export const CELL_BODY_CLASS = "flex h-10 items-center pr-2";
// 「共有中」の並びの行。左右の余白は、射手の表の番号の列と右の余白の合計(32px)の半分ずつで、名前の枠と選択欄の幅がそろう。
export const ROW_CLASS = "flex h-10 items-center px-4";

// 「共有中」の並びの、見出しの下で縦にスクロールする領域。幅をそろえるため、スクロールバーは出さない。
export const SCROLL_AREA_PROPS = {
  className: "relative min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]",
} as const;

// 「共有中」の名前の枠。幅は名前の長さによらず、行の幅いっぱいである。
export const TAG_CLASS =
  "flex h-8 w-full min-w-0 items-center rounded-lg border bg-card text-card-foreground text-sm";
