import type { ReactNode } from "react";

// 成績の1項目。薄い小さな見出しを上に、値を下に置く。詳細の成績の欄と分析が使う。
export function Stat({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-muted-foreground text-xs">{label}</span>
      {children}
    </div>
  );
}
