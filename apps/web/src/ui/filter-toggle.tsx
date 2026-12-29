import { buttonVariants } from "./button";
import { cn } from "./cn";

// 絞り込みの領域を開閉する、ヘッダーの操作。図柄と名前は開閉によらず一定で、開閉は`aria-expanded`と背景(開いている間は条件の選択中と同じ濃さの`bg-foreground/10`、そのホバーはより濃い`bg-foreground/15`)で示す。
export function FilterToggle({
  label,
  open,
  panelId,
  onToggle,
  testId,
}: {
  // ボタンの名前。画面には出さない。
  label: string;
  open: boolean;
  panelId: string;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      aria-label={label}
      onClick={onToggle}
      data-testid={testId}
      className={cn(
        buttonVariants({ variant: "ghost" }),
        "size-8 px-0",
        open && "bg-foreground/10 hover:bg-foreground/15",
      )}
    >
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
