"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import { FetchState } from "@/components/fetch-state";
import { FieldError } from "@/components/field-error";
import { ScreenFrame } from "@/components/screen-frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isBlank } from "../domain/team";
import { BackToTeams, TeamBody, TeamCenteredBody } from "./team-layout";
import { TeamAddSkeleton } from "./team-skeletons";
import { useTeamCommands } from "./teams-context";
import {
  type FailurePlace,
  type OperationFailure,
  useTeamOperations,
} from "./use-team-screen";
import { UserNameSetupForm, useUserName } from "./user-name";

// その区画の失敗。一致なしは欄固有。
function sectionFailure(failure: OperationFailure | null, place: FailurePlace) {
  return failure?.place === place
    ? { text: failure.text, field: failure.status === "no-match" }
    : null;
}

// 1つの欄と1つの操作のボタンの区画。ボタンは処理中だけ無効にし、欄が`isEmpty`のときは送らず、欄の下に`requiredText`を出す。
function AddSection({
  label,
  submitLabel,
  requiredText,
  isEmpty,
  value,
  onChange,
  busy,
  failure,
  onSubmit,
}: {
  label: string;
  submitLabel: string;
  requiredText: string;
  isEmpty: (value: string) => boolean;
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  // この区画の操作の失敗。欄固有の失敗(`field`が真。招待コードに一致なし)は、欄を赤枠にして直下に、それ以外はボタンの下に出す。
  failure: { text: string; field: boolean } | null;
  onSubmit: () => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const [empty, setEmpty] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    setEmpty(isEmpty(value));
    if (!isEmpty(value)) onSubmit();
  }
  const fieldError = empty
    ? requiredText
    : failure?.field
      ? failure.text
      : undefined;
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <FieldError errorId={errorId} error={fieldError}>
        {(aria) => (
          <>
            <label htmlFor={inputId} className="text-muted-foreground text-xs">
              {label}
            </label>
            <Input
              id={inputId}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              {...aria}
            />
          </>
        )}
      </FieldError>
      <Button type="submit" disabled={busy}>
        {submitLabel}
      </Button>
      {failure && !failure.field && (
        <p role="alert" className="text-center text-destructive text-sm">
          {failure.text}
        </p>
      )}
    </form>
  );
}

// 招待コードは空文字だけを空とする。空白だけなどの不正なコードは送り、サーバーが一致なしを返す。
function isEmptyCode(code: string): boolean {
  return code === "";
}

// チームの追加の画面の本文。上に招待コードでの加入、下にチームの作成。成功したら、そのチームの画面へ進み、移るまで処理中のままにする。
function TeamAddForm() {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const { failure, busy, run } = useTeamOperations<never>();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  return (
    <ScreenFrame leading={<BackToTeams />} title={t("addTeam")}>
      <TeamCenteredBody>
        <AddSection
          label={t("inviteCode")}
          submitLabel={t("joinOtherTeam")}
          requiredText={t("inviteCodeRequired")}
          isEmpty={isEmptyCode}
          value={code}
          onChange={setCode}
          busy={busy}
          failure={sectionFailure(failure, "join")}
          onSubmit={() =>
            void run(
              "joinTeam",
              () => commands.joinTeam(code),
              commands.enterTeam,
              "join",
            )
          }
        />
        <div className="border-t pt-6">
          <AddSection
            label={t("teamName")}
            submitLabel={t("createOwnTeam")}
            requiredText={t("teamNameRequired")}
            isEmpty={isBlank}
            value={name}
            onChange={setName}
            busy={busy}
            failure={sectionFailure(failure, "create")}
            onSubmit={() =>
              void run(
                "createTeam",
                () => commands.createTeam(name),
                commands.enterTeam,
                "create",
              )
            }
          />
        </div>
      </TeamCenteredBody>
    </ScreenFrame>
  );
}

// チームの追加の画面。ユーザー名を読み、読み込みの間は本文全体のスケルトン1つ、失敗は再試行、決めていなければ設定の画面、決めていれば追加の画面を出す。
export function TeamAddScreen() {
  const t = useTranslations("teams");
  const { view, retry, userName, changeUserName } = useUserName();
  if (view.status === "ok" && userName !== null) return <TeamAddForm />;
  return (
    <ScreenFrame leading={<BackToTeams />} title={t("addTeam")}>
      {view.status === "ok" ? (
        <TeamCenteredBody>
          <UserNameSetupForm changeUserName={changeUserName} />
        </TeamCenteredBody>
      ) : view.status === "loading" ? (
        <TeamCenteredBody>
          <FetchState
            view={view}
            onRetry={retry}
            loading={<TeamAddSkeleton />}
          />
        </TeamCenteredBody>
      ) : (
        <TeamBody>
          <FetchState view={view} onRetry={retry} loading={null} />
        </TeamBody>
      )}
    </ScreenFrame>
  );
}
