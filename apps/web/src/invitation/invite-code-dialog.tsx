"use client";

import { Dialog, DialogContent } from "@/ui";
import { InviteCodeForm } from "./invite-code-form";

// 招待コードを入力するダイアログ。
export function InviteCodeDialog({
  open,
  onOpenChange,
  title,
  pathOf,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  // コードの参加の画面の経路。
  pathOf: (code: string) => string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-label={title}>
        <div className="flex flex-col gap-3">
          <InviteCodeForm pathOf={pathOf} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
