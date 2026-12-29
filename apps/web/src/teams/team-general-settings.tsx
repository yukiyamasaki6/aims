"use client";

import { useTranslations } from "next-intl";
import type { MouseEvent } from "react";
import { TEAM_SETTINGS_NAME_HASH } from "@/routes";
import { ActionRowList, Button, buttonVariants, cn, RowContent } from "@/ui";
import { isTeamAdmin, type TeamView } from "./team";

// チーム設定の分類「全般」の本文。上から、チームの名前の行、「脱退」、「チームを削除」(管理者だけ。下の2つは赤字だけで、確認ダイアログを開く)。
// name: 表示するチームの名前。busy: 確認の操作の処理中。onEditName: チーム名の項目の画面へ移る。
export function TeamGeneralSettings({
  view: { selfId, team },
  name,
  busy,
  onEditName,
  onLeave,
  onDelete,
}: {
  view: TeamView;
  name: string;
  busy: boolean;
  onEditName: () => void;
  onLeave: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("teams");
  const isAdmin = isTeamAdmin(team, selfId);
  const rowClass = cn(buttonVariants({ variant: "ghost", size: "row" }));
  const action = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="ghost"
      size="row"
      className="text-destructive hover:text-destructive"
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  return (
    <ActionRowList>
      {isAdmin ? (
        <a
          href={TEAM_SETTINGS_NAME_HASH}
          onClick={(event: MouseEvent) => {
            event.preventDefault();
            onEditName();
          }}
          className={rowClass}
        >
          <RowContent
            name={t("teamName")}
            value={name}
            action={t("teamNameChange")}
          />
        </a>
      ) : (
        <div className={cn(rowClass, "pointer-events-none")}>
          <RowContent name={t("teamName")} value={name} action={null} />
        </div>
      )}
      {action(t("leaveTeam"), onLeave)}
      {isAdmin && action(t("deleteTeam"), onDelete)}
    </ActionRowList>
  );
}
