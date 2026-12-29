"use client";

import { MoreHorizontal, UserRoundPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { InviteCode } from "@/invitation";
import {
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/ui";
import {
  type AfterLeave,
  RoundInviteDialog,
  RoundLeaveDialog,
} from "../membership";

// 招待のボタン。押すと招待のダイアログを開く。
export function RoundInviteButton({
  roundId,
  invite,
}: {
  roundId: string;
  invite: InviteCode | null;
}) {
  const t = useTranslations("rounds");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={t("invite")}
        data-testid="round-invite-trigger"
        className="cursor-pointer p-1"
        onClick={() => setOpen(true)}
      >
        <UserRoundPlus className="size-6" />
      </button>
      {open && (
        <RoundInviteDialog
          roundId={roundId}
          invite={invite}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

// ラウンドのメニュー。「射手を登録」(`onShooters`がnullなら出さない)と、ほかに所有者がいる(`shared`)ときは「ラウンドから抜ける」、いないときは「ラウンドを削除」を出す。確認のダイアログは項目が替わっても開いたままにし、開いている間だけ描く。
export function RoundMenu({
  roundId,
  shared,
  onLeft,
  onDelete,
  onShooters,
}: {
  roundId: string;
  shared: boolean;
  onShooters: (() => void) | null;
  onLeft: AfterLeave;
  onDelete: () => void;
}) {
  const t = useTranslations("rounds");
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("roundMenuLabel")}
          data-testid="round-menu-trigger"
          className="p-1"
        >
          <MoreHorizontal className="size-6" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {onShooters && (
            <DropdownMenuItem data-testid="round-shooters" onClick={onShooters}>
              {t("shooterManage")}
            </DropdownMenuItem>
          )}
          {shared ? (
            <DropdownMenuItem
              data-testid="round-leave"
              onClick={() => setLeaveOpen(true)}
            >
              {t("membersLeave")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              data-testid="round-delete"
              className="text-destructive data-[highlighted]:text-destructive"
              onClick={() => setDeleteOpen(true)}
            >
              {t("roundDelete")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {leaveOpen && (
        <RoundLeaveDialog
          onClose={() => setLeaveOpen(false)}
          roundId={roundId}
          onLeft={onLeft}
        />
      )}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        description={t("roundDeleteConfirm")}
        onConfirm={onDelete}
      />
    </>
  );
}
