import type { ReactNode } from "react";

// 行を縦に並べ、行の間だけに線を引く。囲み枠は持たない。
export function RowList({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col [&>*:not(:last-child)]:border-b [&>*:not(:last-child)]:border-border">
      {children}
    </div>
  );
}

// 行の名と、その右の領域(値と操作)。行の中身は高さ44pxの1段に上揃えで固定する。行全体はリンクにしない。
export function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-x-3 px-3 text-sm">
      <span className="flex h-11 shrink-0 items-center">{name}</span>
      {children}
    </div>
  );
}
