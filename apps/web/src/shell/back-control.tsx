import { ChevronLeft } from "lucide-react";

// リンク・ボタンに共通の外観。フォーカス表示はブラウザの既定を使う。
export const BACK_CONTROL_CLASS =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-none border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:hover:text-muted-foreground";

export function BackIcon() {
  return <ChevronLeft aria-hidden="true" className="size-6" strokeWidth={2} />;
}
