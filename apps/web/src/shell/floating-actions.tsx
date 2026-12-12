import { LogIn, Plus } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { AppLink } from "./app-link";

const SHAPE =
  "flex h-14 items-center justify-center gap-2 rounded-full px-5 shadow-lg transition-colors";
const PRIMARY = `${SHAPE} bg-primary text-primary-foreground hover:bg-primary/80`;

// 画面の右下に固定して、縦に並べる操作。上に副の操作、下に主の操作を置く。呼び出し側は、`ScreenFrame`の子でスクロールの入れ物の外に置き、本文の下の余白を`pb-44`にする。
export function FloatingActions({ children }: { children: ReactNode }) {
  return (
    <div className="fixed right-6 bottom-6 flex flex-col items-end gap-3">
      {children}
    </div>
  );
}

// 主の操作のリンク。
export function FloatingActionLink({
  children,
  ...props
}: Omit<ComponentProps<typeof AppLink>, "className">) {
  return (
    <AppLink {...props} className={PRIMARY}>
      <Plus aria-hidden="true" className="size-5" />
      {children}
    </AppLink>
  );
}

// 主の操作のボタン。
export function FloatingActionButton({
  children,
  ...props
}: Omit<ComponentProps<"button">, "className" | "type">) {
  return (
    <button {...props} type="button" className={PRIMARY}>
      <Plus aria-hidden="true" className="size-5" />
      {children}
    </button>
  );
}

// 副の操作の、招待コードでの参加のボタン。
export function FloatingJoinButton({
  children,
  ...props
}: Omit<ComponentProps<"button">, "className" | "type">) {
  return (
    <button
      {...props}
      type="button"
      className={`${SHAPE} border bg-card text-card-foreground hover:bg-muted`}
    >
      <LogIn aria-hidden="true" className="size-5" />
      {children}
    </button>
  );
}
