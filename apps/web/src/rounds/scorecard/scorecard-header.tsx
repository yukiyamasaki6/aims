"use client";

import {
  LogOut,
  MoreHorizontal,
  Share2,
  Trash2,
  UsersRound,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { InviteCode } from "@/invitation";
import {
  ConfirmDialog,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/ui";
import {
  type AfterLeave,
  RoundInviteDialog,
  RoundLeaveDialog,
} from "../membership";

// アイコンと文言を並べるメニューの項目。
const MENU_ITEM_CLASS = "flex items-center gap-2";

// 読むだけでないラウンドのメニュー。招待、「射手管理」(`onShooters`がnullなら出さない)、区切り線の後に、ほかに所有者がいる(`shared`)ときは「抜ける」、いないときは「削除」を出す。ダイアログは、開いている間だけ描き、項目が替わっても開いたままにする。
export function RoundMenu({
  roundId,
  invite,
  shared,
  onLeft,
  onDelete,
  onShooters,
}: {
  roundId: string;
  invite: InviteCode | null;
  shared: boolean;
  onShooters: (() => void) | null;
  onLeft: AfterLeave;
  onDelete: () => void;
}) {
  const t = useTranslations("rounds");
  const [inviteOpen, setInviteOpen] = useState(false);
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
          <DropdownMenuItem
            data-testid="round-invite-trigger"
            className={MENU_ITEM_CLASS}
            onClick={() => setInviteOpen(true)}
          >
            <Share2 className="size-4" />
            {t("inviteMenuItem")}
          </DropdownMenuItem>
          {onShooters && (
            <DropdownMenuItem
              data-testid="round-shooters"
              className={MENU_ITEM_CLASS}
              onClick={onShooters}
            >
              <UsersRound className="size-4" />
              {t("shooterManage")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {shared ? (
            <DropdownMenuItem
              data-testid="round-leave"
              className={MENU_ITEM_CLASS}
              onClick={() => setLeaveOpen(true)}
            >
              <LogOut className="size-4" />
              {t("roundLeave")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              data-testid="round-delete"
              className={cn(
                MENU_ITEM_CLASS,
                "text-destructive data-[highlighted]:text-destructive",
              )}
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              {t("roundDelete")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {inviteOpen && (
        <RoundInviteDialog
          roundId={roundId}
          invite={invite}
          onClose={() => setInviteOpen(false)}
        />
      )}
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
