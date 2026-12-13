"use client";

import { useTranslations } from "next-intl";
import { NameFirst } from "@/profile";
import { Dialog, DialogContent, DialogTitle, NameForm } from "@/ui";
import { isBlank } from "./team";
import { useTeams } from "./teams-context";
import { useFailureText } from "./use-team-operations";

// チーム名の欄と作成。ユーザー名は、開く前に`NameFirst`が決めさせる。成功したら、そのチームの画面へ進む。
function CreateForm() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const failureText = useFailureText();
  return (
    <NameForm
      label={t("teamName")}
      value=""
      submitLabel={t("create")}
      validate={(name) => (isBlank(name) ? t("teamNameRequired") : null)}
      onSave={async (name) => {
        const result = await teams.createTeam(name);
        if (result.status !== "ok")
          return failureText("createTeam", result.status);
        teams.enterTeam(result.data);
        return null;
      }}
    />
  );
}

export function TeamCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("teams");
  if (!open) return null;
  return (
    <NameFirst
      description={t("nameSetupForCreate")}
      onCancel={() => onOpenChange(false)}
    >
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <div className="flex flex-col gap-3">
            <DialogTitle className="sr-only">{t("createTeam")}</DialogTitle>
            <CreateForm />
          </div>
        </DialogContent>
      </Dialog>
    </NameFirst>
  );
}
