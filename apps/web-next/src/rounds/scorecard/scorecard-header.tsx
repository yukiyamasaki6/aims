"use client";

import { MoreHorizontal, Share2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  InlineTextEditor,
} from "@/ui";
import { RoundLeaveDialog } from "../membership";
import { NAME_MAX_LENGTH } from "../rules";

// 箱の左を、ヘッダーのタイトルの左の余白(6px)のうち3pxだけ左へ出す。残る3pxは、入力欄のフォーカスの縁(3px)がタイトルの枠で切れない余裕である。
const NAME_OFFSET = "-ml-[3px]";

// ヘッダーのラウンド名。編集を始めたときの名前と異なる確定のときだけ、名前を変える。
export function RoundNameEditor({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (name: string) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <InlineTextEditor
      value={name}
      placeholder={t("roundName")}
      inputLabel={t("roundName")}
      maxLength={NAME_MAX_LENGTH}
      displayTestId="round-name-display"
      inputTestId="round-name-input"
      className={NAME_OFFSET}
      onCommit={onCommit}
    />
  );
}

// 共有のボタン。押すと所有者のダイアログを開く。
export function RoundShareButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("rounds");
  return (
    <button
      type="button"
      aria-label={t("roundShareLabel")}
      data-testid="round-share-trigger"
      className="cursor-pointer p-1"
      onClick={onClick}
    >
      <Share2 className="size-6" />
    </button>
  );
}

// ラウンドのメニュー。項目は1つで、ほかに所有者がいる(`shared`)ときは「ラウンドから抜ける」、いないときは「ラウンドを削除」を出す。確認のダイアログは項目が替わっても開いたままにする。
export function RoundMenu({
  roundId,
  shared,
  onLeft,
  onDelete,
}: {
  roundId: string;
  shared: boolean;
  onLeft: () => void;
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
      <RoundLeaveDialog
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        roundId={roundId}
        onLeft={onLeft}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        description={t("roundDeleteConfirm")}
        onConfirm={onDelete}
      />
    </>
  );
}
