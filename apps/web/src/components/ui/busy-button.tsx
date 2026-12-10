import { Loader2 } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

// 処理中の表示を持つボタン。処理中は無効(`disabled`)にし、spinnerが真(既定)ならスピナーも出す。
// 処理中の判定は呼び出し側が持ち、この部品は表現だけを担う。
export function BusyButton({
  busy,
  spinner = true,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "disabled"> & {
  busy: boolean;
  spinner?: boolean;
}) {
  return (
    <Button {...props} disabled={busy}>
      {busy && spinner && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </Button>
  );
}
