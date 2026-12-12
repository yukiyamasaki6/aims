"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import { useOperation } from "@/action";
import { NameFirst } from "@/profile";
import {
  BusyButton,
  Dialog,
  DialogContent,
  DialogTitle,
  FieldError,
  Input,
} from "@/ui";
import { isBlank } from "./team";
import { useTeams } from "./teams-context";
import { useFailureText } from "./use-team-operations";

// チーム名の欄と作成。ユーザー名は、開く前に`NameFirst`が決めさせる。成功したら、そのチームの画面へ進む。
function CreateForm() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const failureText = useFailureText();
  const [name, setName] = useState("");
  const [empty, setEmpty] = useState(false);
  const { pending, failure, run } = useOperation<true, string>();
  const inputId = useId();
  const errorId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setEmpty(isBlank(name));
    if (isBlank(name)) return;
    const result = await run(
      true,
      () => teams.createTeam(name),
      (sent) =>
        sent.status === "ok" ? null : failureText("createTeam", sent.status),
      (sent) => sent.status === "ok",
    );
    if (result?.status === "ok") teams.enterTeam(result.data);
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => void submit(event)}
    >
      <FieldError
        errorId={errorId}
        error={empty ? t("teamNameRequired") : undefined}
      >
        {(aria) => (
          <>
            <label htmlFor={inputId} className="text-muted-foreground text-xs">
              {t("teamName")}
            </label>
            <Input
              id={inputId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              {...aria}
            />
          </>
        )}
      </FieldError>
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          {failure}
        </p>
      )}
      <BusyButton
        type="submit"
        className="w-full"
        busy={pending !== null}
        spinner={pending !== null}
      >
        {t("create")}
      </BusyButton>
    </form>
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
