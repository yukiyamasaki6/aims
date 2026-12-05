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
import { useMountedRef } from "@/hooks/use-mounted-ref";
import { RoundLeaveDialog } from "./round-leave-dialog";
import { useRoundProcedures } from "./rounds-context";
import { useRoundOrigin } from "./use-round-origin";

// スコアカードのラウンドのメニューと、そこから開く、ラウンドから抜ける確認と、ラウンド削除の確認。
// 項目は1つで、ほかに所有者がいる(`shared`)ときは「ラウンドから抜ける」、いないときは「ラウンドを削除」を出す。確認のダイアログは項目が替わっても開いたままにする。
// 削除を確認すると、操作の列への保存の後に、送信の完了を待たず遷移元(ホームまたは履歴)へ置き換えて遷移する。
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
  const mountedRef = useMountedRef();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteRoundConfirmOpen, setDeleteRoundConfirmOpen] = useState(false);

  function handleDeleteRound() {
    void leaving.deleteRoundAndLeave(roundId, origin, () => mountedRef.current);
  }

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
        onOpenChange={setLeaveOpen}
        roundId={roundId}
      />
      <ConfirmDialog
        open={deleteRoundConfirmOpen}
        onOpenChange={setDeleteRoundConfirmOpen}
        description={t("roundDeleteConfirm")}
        onConfirm={handleDeleteRound}
      />
    </>
  );
}
