"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import { FieldError } from "@/components/field-error";
import { ScreenFrame } from "@/components/screen-frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { teamPath } from "@/routes";
import {
  BackToTeams,
  TeamBody,
  TeamCenteredBody,
  TeamLoading,
  TeamLoadState,
} from "./team-load-state";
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

// 1つの欄と1つの操作のボタンの区画。ボタンは処理中だけ無効にし、欄が空のときは押しても送らない。
function AddSection({
  label,
  submitLabel,
  value,
  onChange,
  busy,
  failure,
  onSubmit,
}: {
  label: string;
  submitLabel: string;
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  // この区画の操作の失敗。欄固有の失敗(`field`が真。招待コードに一致なし)は、欄を赤枠にして直下に、それ以外はボタンの下に出す。
  failure: { text: string; field: boolean } | null;
  onSubmit: () => void;
}) {
  const inputId = useId();
  const errorId = useId();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (value !== "") onSubmit();
  }
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <FieldError
        errorId={errorId}
        error={failure?.field ? failure.text : undefined}
      >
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

// チームの追加の画面の本文。上に招待コードでの加入、下にチームの作成。作成のIDは開いたときに1つ払い出し、画面を離れるまで変えない。成功したら、そのチームの画面へ進み、移るまで処理中のままにする。
function TeamAddForm() {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const router = useRouter();
  const { failure, busy, run } = useTeamOperations<never>();
  const [teamId] = useState(() => commands.newTeamId());
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const enter = (id: string) => router.push(teamPath(id));
  return (
    <ScreenFrame leading={<BackToTeams />} title={t("addTeam")}>
      <TeamCenteredBody>
        <AddSection
          label={t("inviteCode")}
          submitLabel={t("joinOtherTeam")}
          value={code}
          onChange={setCode}
          busy={busy}
          failure={sectionFailure(failure, "join")}
          onSubmit={() =>
            void run("joinTeam", () => commands.joinTeam(code), enter, "join")
          }
        />
        <div className="border-t pt-6">
          <AddSection
            label={t("teamName")}
            submitLabel={t("createOwnTeam")}
            value={name}
            onChange={setName}
            busy={busy}
            failure={sectionFailure(failure, "create")}
            onSubmit={() =>
              void run(
                "createTeam",
                () => commands.createTeam({ teamId, name }),
                enter,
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
  const { result, retry, userName, changeUserName } = useUserName();
  if (result?.status === "ok" && userName !== null) return <TeamAddForm />;
  return (
    <ScreenFrame leading={<BackToTeams />} title={t("addTeam")}>
      {result === null ? (
        <TeamCenteredBody>
          <TeamLoading>
            <TeamAddSkeleton />
          </TeamLoading>
        </TeamCenteredBody>
      ) : result.status === "ok" ? (
        <TeamCenteredBody>
          <UserNameSetupForm changeUserName={changeUserName} />
        </TeamCenteredBody>
      ) : (
        <TeamBody>
          <TeamLoadState status={result.status} onRetry={retry} />
        </TeamBody>
      )}
    </ScreenFrame>
  );
}
