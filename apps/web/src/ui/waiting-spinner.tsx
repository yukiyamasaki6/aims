import { Loader2 } from "lucide-react";

// 本文の中の一部を読む間、その場所に出す回る印。待つ間だけ描き、待っていない間は場所を取らない。装飾として描き、支援技術には伝えない。
export function WaitingSpinner({ waiting }: { waiting: boolean }) {
  if (!waiting) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="waiting-spinner"
      className="flex flex-1 items-center justify-center py-6 text-muted-foreground"
    >
      <Loader2 className="size-6 animate-spin" />
    </div>
  );
}
