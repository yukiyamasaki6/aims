import { Children, type ReactNode } from "react";
import { cn } from "./cn";

// 操作する行を包む要素に付ける。下端の1pxに、角の丸みの分だけ左右を縮めた線を引く。末尾の行には引かない。
export const ROW_SEPARATOR_CLASS =
  "relative pb-px not-last:before:absolute not-last:before:inset-x-(--radius) not-last:before:bottom-0 not-last:before:h-px not-last:before:bg-border";

// 行の操作要素に付ける。角丸の形にし、フォーカス枠の上下の辺を隣の線に重ねる。
// 操作要素は、線より上に描くために`relative`にする。`outline-solid`は、`Button`の`outline-none`が消す線の種類を戻す。
export const ROW_SHAPE_CLASS =
  "rounded-lg focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-ring";

// 行を縦に並べ、行の間だけに線を引く。囲み枠は持たない。
export function RowList({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col [&>*:not(:last-child)]:border-b [&>*:not(:last-child)]:border-border">
      {children}
    </div>
  );
}

// 操作する行を縦に並べ、行の間だけに角の丸みを除いた線を引く。子の1つが1行で、falseとnullは行にしない。何も描かない部品は子にしない。
export function ActionRowList({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col">
      {Children.map(
        children,
        (child) =>
          child && (
            // `flex flex-col`が無いと、リンク(`inline-flex`)の下に余白が出る。
            <div className={cn(ROW_SEPARATOR_CLASS, "flex flex-col")}>
              {child}
            </div>
          ),
      )}
    </div>
  );
}

// 行全体を操作する要素の中身。行の名、値、操作の文言を1段に並べ、値はあふれたら省略する。
export function RowContent({
  name,
  value,
  action,
}: {
  name: string;
  value: string;
  action: ReactNode;
}) {
  return (
    <>
      <span className="shrink-0">{name}</span>
      <span className="ml-3 min-w-0 flex-1 truncate text-left text-muted-foreground">
        {value}
      </span>
      <span className="ml-3 flex shrink-0 items-center gap-1 px-2.5 font-medium text-[0.8rem]">
        {action}
      </span>
    </>
  );
}
