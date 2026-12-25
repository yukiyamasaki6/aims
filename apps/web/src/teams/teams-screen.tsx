"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { InviteCodeDialog } from "@/invitation";
import { NameFirst } from "@/profile";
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
  FetchState,
  ROW_SEPARATOR_CLASS,
  ROW_SHAPE_CLASS,
  SectionHeading,
  useFetchResult,
} from "@/ui";
import type { TeamSummary } from "./team";
import { TeamCreateDialog } from "./team-create-dialog";
import { TeamBody } from "./team-layout";
import { TeamRowsSkeleton } from "./team-skeletons";
import { useTeams } from "./teams-context";

// チームの一覧の画面。所属するチームの一覧を持つ。見出しは先に描き、チームの行は読めるまで棒にする。読めなければ、その区画に失敗を出す。
export function TeamsScreen() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const { view, retry } = useFetchResult(teams.loadTeams, teams.whenOnline);
  const listFailed = view.status === "offline" || view.status === "error";
  return (
    <ScreenFrame title={t("title")}>
      <TeamBody className="pb-44">
        <section className="flex flex-1 flex-col">
          <SectionHeading>{t("joinedTeamsHeading")}</SectionHeading>
          {view.status === "ok" ? (
            <TeamList teams={view.data} />
          ) : listFailed ? (
            <FetchState view={view} onRetry={retry} />
          ) : (
            <TeamRowsSkeleton />
          )}
        </section>
      </TeamBody>
      <TeamListActions />
    </ScreenFrame>
  );
}

// 参加と作成の操作。一覧を読めないときも出し、それぞれの操作の中で通信とユーザー名を確かめる。どちらも、ユーザー名の設定を先に出す。
function TeamListActions() {
  const t = useTranslations("teams");
  const [open, setOpen] = useState<"join" | "create" | null>(null);
  const toggle = (dialog: "join" | "create") => (next: boolean) =>
    setOpen(next ? dialog : null);
  return (
    <>
      <FloatingActions>
        <FloatingJoinButton onClick={() => setOpen("join")}>
          {t("joinTeam")}
        </FloatingJoinButton>
        <FloatingActionButton onClick={() => setOpen("create")}>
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
