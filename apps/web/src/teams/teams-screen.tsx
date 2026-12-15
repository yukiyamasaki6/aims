"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { InviteCodeDialog } from "@/invitation";
import { NameFirst, useUserName, useUserNameInput } from "@/profile";
import { teamInvitePath, teamPath } from "@/routes";
import {
  AppLink,
  FloatingActionButton,
  FloatingActions,
  FloatingJoinButton,
  ScreenFrame,
} from "@/shell";
import {
  cn,
  EditableName,
  FetchState,
  ROW_SEPARATOR_CLASS,
  ROW_SHAPE_CLASS,
  SectionHeading,
  useFetchResult,
  useHydrated,
} from "@/ui";
import type { TeamSummary } from "./team";
import { TeamCreateDialog } from "./team-create-dialog";
import { TeamBody } from "./team-layout";
import { TeamRowsSkeleton, UserNameSkeleton } from "./team-skeletons";
import { useTeams } from "./teams-context";

// チームの一覧の画面。自分のユーザー名と、所属するチームの一覧を持つ。見出しは先に描き、ユーザー名とチームの行は、それぞれ読めるまで棒にする(端末にユーザー名の写しがあれば待たない)。読めなければ、その区画に失敗を出す。
export function TeamsScreen() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const name = useUserName();
  const { view, retry } = useFetchResult(teams.loadTeams, teams.whenOnline);
  const listFailed = view.status === "offline" || view.status === "error";
  return (
    <ScreenFrame title={t("title")}>
      <TeamBody className="pb-44">
        <UserNameSection
          userName={name.userName}
          // 一覧も読めないときは、一覧の区画の失敗の表示で再試行する。
          failure={listFailed ? null : name.failure}
          onRetry={name.retry}
        />
        <section className="flex flex-1 flex-col">
          <SectionHeading>{t("joinedTeamsHeading")}</SectionHeading>
          {view.status === "ok" ? (
            <TeamList teams={view.data} />
          ) : listFailed ? (
            <FetchState
              view={view}
              onRetry={() => {
                name.retry();
                retry();
              }}
            />
          ) : (
            <TeamRowsSkeleton />
          )}
        </section>
      </TeamBody>
      <TeamListActions />
    </ScreenFrame>
  );
}

// ユーザー名の区画。userNameがundefinedは端末に写しが無く読み込み中(失敗があればその表示)。
function UserNameSection({
  userName,
  failure,
  onRetry,
}: {
  userName: string | null | undefined;
  failure: "offline" | "error" | null;
  onRetry: () => void;
}) {
  const t = useTranslations("profile");
  const { validate, save } = useUserNameInput();
  return (
    <section>
      <SectionHeading>{t("userName")}</SectionHeading>
      {userName !== undefined ? (
        <EditableName
          title={t("editTitle")}
          label={t("userName")}
          placeholder={t("userNamePlaceholder")}
          value={userName ?? ""}
          className="ml-1.5"
          validate={validate}
          onSave={save}
        />
      ) : failure ? (
        <FetchState view={{ status: failure }} onRetry={onRetry} />
      ) : (
        <UserNameSkeleton />
      )}
    </section>
  );
}

// 参加と作成の操作。一覧を読めないときも出し、それぞれの操作の中で通信とユーザー名を確かめる。どちらも、ユーザー名の設定を先に出す。
function TeamListActions() {
  const t = useTranslations("teams");
  const hydrated = useHydrated();
  const [open, setOpen] = useState<"join" | "create" | null>(null);
  const toggle = (dialog: "join" | "create") => (next: boolean) =>
    setOpen(next ? dialog : null);
  return (
    <>
      <FloatingActions>
        <FloatingJoinButton onClick={() => setOpen("join")}>
          {t("joinTeam")}
        </FloatingJoinButton>
        <FloatingActionButton
          data-hydrated={hydrated}
          onClick={() => setOpen("create")}
        >
          {t("createTeam")}
        </FloatingActionButton>
      </FloatingActions>
      {open === "join" && (
        <NameFirst
          description={t("nameSetupForJoin")}
          onCancel={() => setOpen(null)}
        >
          <InviteCodeDialog
            open
            onOpenChange={toggle("join")}
            title={t("joinTeam")}
            pathOf={teamInvitePath}
          />
        </NameFirst>
      )}
      <TeamCreateDialog
        open={open === "create"}
        onOpenChange={toggle("create")}
      />
    </>
  );
}

function TeamList({ teams }: { teams: TeamSummary[] }) {
  const t = useTranslations("teams");
  if (teams.length === 0) {
    return (
      <p className="text-center text-muted-foreground text-sm">
        {t("noTeams")}
      </p>
    );
  }
  return (
    <ul>
      {teams.map((team) => (
        <li key={team.id} className={ROW_SEPARATOR_CLASS}>
          <AppLink
            href={teamPath(team.id)}
            className={cn(
              "relative block truncate p-3 text-sm transition-colors hover:bg-muted/60",
              ROW_SHAPE_CLASS,
            )}
          >
            {team.name}
          </AppLink>
        </li>
      ))}
    </ul>
  );
}
