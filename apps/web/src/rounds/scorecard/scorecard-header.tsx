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
  EditableName,
} from "@/ui";
import {
  type AfterLeave,
  RoundInviteDialog,
  RoundLeaveDialog,
} from "../membership";
import { NAME_MAX_LENGTH } from "../rules";

// 箱の左を、ヘッダーのタイトルの左の余白(6px)のうち3pxだけ左へ出す。残る3pxは、フォーカスの縁がタイトルの枠で切れない余裕である。
const NAME_OFFSET = "-ml-[3px]";

// ヘッダーのラウンド名。開いたときの名前と異なる保存のときだけ、名前を変える。
export function RoundNameEditor({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (name: string) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <EditableName
      title={t("editRoundName")}
      label={t("roundName")}
      placeholder={t("roundName")}
      value={name}
      maxLength={NAME_MAX_LENGTH}
      testId="round-name-display"
      className={NAME_OFFSET}
      onSave={(next) => {
        onCommit(next);
        return null;
      }}
    />
  );
}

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
// `onLeave`は、外れる確定を押した時点で呼び、外れた後の移動を受け取る。移らなければ、確認を閉じる。
export function RoundMenu({
  roundId,
  shared,
  onLeave,
  onDelete,
  onShooters,
}: {
  roundId: string;
  shared: boolean;
  onShooters: (() => void) | null;
  onLeave: () => AfterLeave;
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
          onConfirm={() => {
            const move = onLeave();
            return async (newRoundId) => {
              const moved = await move(newRoundId);
              if (moved === false) setLeaveOpen(false);
              return moved !== false;
            };
          }}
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
