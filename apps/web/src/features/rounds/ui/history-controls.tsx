"use client";

import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ヘッダーの操作。図柄と名前は開閉によらず一定で、開閉は`aria-expanded`と背景(開いている間は`bg-muted`、そのホバーはより濃い`bg-foreground/10`)で示す。
// 開いた直後はフォーカスがこのボタンに残るため、開いている間はこのボタンでのEscでも閉じる(フィルターの中のEscと同じ扱い)。
export function HistoryControls({
  open,
  panelId,
  onToggle,
}: {
  open: boolean;
  panelId: string;
  onToggle: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open || event.defaultPrevented) return;
        event.preventDefault();
        onToggle();
      }}
      data-testid="history-controls-toggle"
      className={cn(
        buttonVariants({ variant: "ghost" }),
        "size-8 px-0",
        open && "bg-muted hover:bg-foreground/10",
      )}
    >
      <span className="sr-only">{t("historyFilterTitle")}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 5h18l-7 8v6l-4 2v-8z" />
      </svg>
    </button>
  );
}
