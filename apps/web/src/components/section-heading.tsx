import type { ReactNode } from "react";

// 区画の見出し。区画(`section`)の先頭に置き、区画の`aria-labelledby`に`id`を渡す。見出しの下の間隔だけを持つ。
export function SectionHeading({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <h2 id={id} className="mb-3 font-semibold text-base">
      {children}
    </h2>
  );
}
