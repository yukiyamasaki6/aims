import type { ReactNode } from "react";

// 区画の見出し。区画(`section`)の先頭に置く。見出しの下の間隔だけを持つ。
export function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="mb-3 font-semibold text-base">{children}</h2>;
}
