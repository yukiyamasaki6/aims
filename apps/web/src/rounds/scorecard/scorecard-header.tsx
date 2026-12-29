"use client";

import {
  LogOut,
  MoreHorizontal,
  Share2,
  Trash2,
  UsersRound,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useState } from "react";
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

// ヘッダーのアイコンのボタン1つが使う幅。ボタン32pxと、間隔2px。
const ICON_SLOT_WIDTH = 34;

// 常に出す操作(先頭の子)の後に、残る幅へアイコンのボタンが1つ入るかを返す。渡す要素は、幅が中身で変わらないものにする。
function useIconFits() {
  const [fits, setFits] = useState(false);
  const ref = useCallback((node: HTMLDivElement | null) => {
    const fixed = node?.firstElementChild;
    if (!node || !(fixed instanceof HTMLElement)) return;
    const observer = new ResizeObserver(() =>
      setFits(node.clientWidth - fixed.offsetWidth >= ICON_SLOT_WIDTH),
    );
    observer.observe(node);
    observer.observe(fixed);
    return () => observer.disconnect();
  }, []);
  return { ref, fits };
}

// 読むだけでないラウンドの操作。常に出す操作(`children`)の後の招待は、幅に入ればアイコンで出し、入らなければメニューの項目にする。メニューは、その招待、「射手管理」(`onShooters`がnullなら出さない)、区切り線の後に、ほかに所有者がいる(`shared`)ときは「抜ける」、いないときは「削除」を出す。ダイアログは、開いている間だけ描き、項目やアイコンが替わっても開いたままにする。
export function RoundActions({
  roundId,
  invite,
  shared,
  onLeft,
  onDelete,
  onShooters,
  children,
}: {
  roundId: string;
  invite: InviteCode | null;
  shared: boolean;
  onShooters: (() => void) | null;
  onLeft: AfterLeave;
  onDelete: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("rounds");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const inviteIcon = useIconFits();
  return (
    <>
      <div
        ref={inviteIcon.ref}
        className="flex min-w-0 grow basis-0 items-center justify-end gap-0.5"
      >
        <div className="flex shrink-0 items-center gap-0.5">{children}</div>
        {inviteIcon.fits && (
          <button
            type="button"
            aria-label={t("invite")}
            data-testid="round-invite-trigger"
            className="p-1"
            onClick={() => setInviteOpen(true)}
          >
            <Share2 className="size-6" />
          </button>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("roundMenuLabel")}
          data-testid="round-menu-trigger"
          className="p-1"
        >
          <MoreHorizontal className="size-6" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {!inviteIcon.fits && (
            <DropdownMenuItem
              data-testid="round-invite-trigger"
              className={MENU_ITEM_CLASS}
              onClick={() => setInviteOpen(true)}
            >
              <Share2 className="size-4" />
              {t("inviteMenuItem")}
            </DropdownMenuItem>
          )}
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
          {(!inviteIcon.fits || onShooters) && <DropdownMenuSeparator />}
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
