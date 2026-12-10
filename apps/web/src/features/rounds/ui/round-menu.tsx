"use client";

import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RoundLeaveDialog } from "./round-leave-dialog";
import { useRoundProcedures } from "./rounds-context";
import { useRoundOrigin } from "./use-round-origin";

// スコアカードのラウンドのメニューと、そこから開く、ラウンドから抜ける確認と、ラウンド削除の確認。
// 項目は1つで、ほかに所有者がいる(`shared`)ときは「ラウンドから抜ける」、いないときは「ラウンドを削除」を出す。確認のダイアログは項目が替わっても開いたままにする。
// 削除を確認すると、端末への保存と送信の完了を待たず、遷移元(ホームまたは履歴)へ置き換えて遷移する。
export function RoundMenu({
  roundId,
  shared,
}: {
  roundId: string;
  shared: boolean;
}) {
  const t = useTranslations("rounds");
  const { leaving } = useRoundProcedures();
  const origin = useRoundOrigin();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteRoundConfirmOpen, setDeleteRoundConfirmOpen] = useState(false);

  return (
    <>
      <DropdownMenu modal={false}>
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
              onClick={() => setDeleteRoundConfirmOpen(true)}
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
      />
      <ConfirmDialog
        open={deleteRoundConfirmOpen}
        onOpenChange={setDeleteRoundConfirmOpen}
        description={t("roundDeleteConfirm")}
        onConfirm={() => leaving.deleteRoundAndLeave(roundId, origin)}
      />
    </>
  );
}
