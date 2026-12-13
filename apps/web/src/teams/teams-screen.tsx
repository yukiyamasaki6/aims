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
  useAppFollow,
} from "@/shell";
import {
  cn,
  EditableName,
  FetchState,
  ROW_SEPARATOR_CLASS,
  ROW_SHAPE_CLASS,
  SectionHeading,
  useHydrated,
} from "@/ui";
import type { TeamSummary } from "./team";
import { TeamCreateDialog } from "./team-create-dialog";
import { TeamBody } from "./team-layout";
import { TeamsScreenSkeleton } from "./team-skeletons";
import { useTeamData, useTeams } from "./teams-context";

const LOADING = { status: "loading" } as const;

function failureOf(view: {
  status: string;
}): { status: "offline" | "error" } | null {
  if (view.status === "offline") return { status: "offline" };
  if (view.status === "error") return { status: "error" };
  return null;
}

// チームの一覧の画面。自分のユーザー名と、所属するチームの一覧を持つ。端末にユーザー名の写しがあれば待たず、チームの一覧を読み終えるまで、本文全体のスケルトン1つを出し、読み終えてから全体を出す。
export function TeamsScreen() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const name = useUserName();
  const { view, retry } = useTeamData(teams.loadTeams);
  // どちらかが読み込めなければ、失敗にする。名前の写しが無ければ名前も、一覧とともに読み込めるまで、本文全体のスケルトンを出す。
  const failure = (name.failure && { status: name.failure }) ?? failureOf(view);
  return (
    <ScreenFrame title={t("title")}>
      <TeamBody className="pb-44">
        {failure !== null ||
        name.userName === undefined ||
        view.status !== "ok" ? (
          <FetchState
            view={failure ?? LOADING}
            onRetry={() => {
              name.retry();
              retry();
            }}
            loading={<TeamsScreenSkeleton />}
          />
        ) : (
          <>
            <UserNameSection userName={name.userName} />
            <section className="flex flex-1 flex-col">
              <SectionHeading>{t("joinedTeamsHeading")}</SectionHeading>
              <TeamList teams={view.data} />
            </section>
          </>
        )}
      </TeamBody>
      <TeamListActions />
    </ScreenFrame>
  );
}

function UserNameSection({ userName }: { userName: string | null }) {
  const t = useTranslations("profile");
  const { validate, save } = useUserNameInput();
  return (
    <section>
      <SectionHeading>{t("userName")}</SectionHeading>
      <EditableName
        title={t("editTitle")}
        label={t("userName")}
        placeholder={t("userNamePlaceholder")}
        value={userName ?? ""}
        className="ml-1.5"
        validate={validate}
        onSave={save}
      />
    </section>
  );
}

// 参加と作成の操作。一覧を読めないときも出し、それぞれの操作の中で通信とユーザー名を確かめる。どちらも、ユーザー名の設定を先に出す。
function TeamListActions() {
  const t = useTranslations("teams");
  const follow = useAppFollow();
  const hydrated = useHydrated();
  const [open, setOpen] = useState<"join" | "create" | null>(null);
  const toggle = (dialog: "join" | "create") => (next: boolean) =>
    setOpen(next ? dialog : null);
  return (
    <>
      <FloatingActions>
        <FloatingJoinButton
          data-hydrated={hydrated}
          onClick={() => setOpen("join")}
        >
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
            onSubmit={(code) => follow?.(teamInvitePath(code), false)}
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
