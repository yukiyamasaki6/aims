"use client";

import { useTranslations } from "next-intl";
import { ActionRowList, Button, EditableName } from "@/ui";
import { isBlank, isTeamAdmin, type TeamView } from "./team";
import { useTeams } from "./teams-context";
import { useFailureText } from "./use-team-operations";

// チーム設定の分類「全般」。上にチームの名前(管理者は編集できる)、下に「脱退」と「チームを削除」(管理者だけ。どちらも赤字だけ)の行。どちらも確認ダイアログを開く。
// name: 表示するチームの名前。busy: 確認の操作の処理中。renaming: 改名の処理中。
export function TeamGeneralSettings({
  view: { selfId, team },
  name,
  busy,
  renaming,
  onRenamingChange,
  onRenamed,
  reload,
  onLeave,
  onDelete,
}: {
  view: TeamView;
  name: string;
  busy: boolean;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  onRenamed: (name: string) => void;
  reload: () => void;
  onLeave: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const failureText = useFailureText();
  const isAdmin = isTeamAdmin(team, selfId);

  async function save(next: string) {
    onRenamingChange(true);
    const result = await teams.renameTeam(team.id, next);
    onRenamingChange(false);
    reload();
    if (result.status !== "ok") return failureText("rename", result.status);
    onRenamed(next);
    return null;
  }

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
    <>
      <div className="flex flex-col items-start gap-1">
        <span className="text-muted-foreground text-xs">{t("teamName")}</span>
        {isAdmin ? (
          <EditableName
            title={t("editTeamName")}
            label={t("teamName")}
            placeholder={t("teamName")}
            value={name}
            className="-ml-[6px]"
            disabled={busy || renaming}
            validate={(next) => (isBlank(next) ? t("teamNameRequired") : null)}
            onSave={save}
          />
        ) : (
          <span className="max-w-full truncate text-sm">{name}</span>
        )}
      </div>
      <ActionRowList>
        {action(t("leaveTeam"), onLeave)}
        {isAdmin && action(t("deleteTeam"), onDelete)}
      </ActionRowList>
    </>
  );
}
