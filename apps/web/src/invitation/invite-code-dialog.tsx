"use client";

import { Dialog, DialogContent } from "@/ui";
import { useInvitationNavigation } from "./invitation-context";
import { InviteCodeForm } from "./invite-code-form";

// 招待コードを入力するダイアログ。閉じると、待っている参加の画面への移動をやめる。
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
  const navigation = useInvitationNavigation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) navigation.begin();
        onOpenChange(next);
      }}
    >
      <DialogContent aria-label={title}>
        <div className="flex flex-col gap-3">
          <InviteCodeForm pathOf={pathOf} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
