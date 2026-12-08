"use client";

import { useTranslations } from "next-intl";
import { AppLink } from "@/components/app-link";
import { FetchState } from "@/components/fetch-state";
import { FloatingActionLink } from "@/components/floating-action-link";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { NEW_TEAM_PATH, teamPath } from "@/routes";
import type { TeamSummary } from "../domain/team";
import { TeamBody } from "./team-load-state";
import { TeamsScreenSkeleton } from "./team-skeletons";
import { useTeamCommands, useTeamData } from "./teams-context";
import { UserNameEditor, useUserName } from "./user-name";

const LOADING = { status: "loading" } as const;

function failureOf(view: {
  status: string;
}): { status: "offline" | "error" } | null {
  if (view.status === "offline") return { status: "offline" };
  if (view.status === "error") return { status: "error" };
  return null;
}

// チームの一覧の画面。自分のユーザー名と、所属するチームの一覧だけを持つ。ユーザー名とチームの一覧を読み終えるまで、本文全体のスケルトン1つを出し、読み終えてから全体を出す。
export function TeamsScreen() {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const name = useUserName();
  const { view, retry } = useTeamData(commands.loadTeams);
  // どちらかが読み込めなければ、失敗にする。両方が読み込めるまで、本文全体のスケルトンを出す。
  const failure = failureOf(name.view) ?? failureOf(view);
  return (
    <ScreenFrame title={t("title")}>
      <TeamBody className="pb-24">
        {failure !== null ||
        name.view.status !== "ok" ||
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
            <UserNameEditor
              userName={name.userName}
              changeUserName={name.changeUserName}
            />
            <section className="flex flex-1 flex-col">
              <SectionHeading>{t("joinedTeamsHeading")}</SectionHeading>
              <TeamList teams={view.data} />
            </section>
          </>
        )}
      </TeamBody>
      {name.view.status === "ok" && view.status === "ok" && (
        <FloatingActionLink href={NEW_TEAM_PATH}>
          {t("addTeam")}
        </FloatingActionLink>
      )}
    </ScreenFrame>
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
    <ul className="border-t">
      {teams.map((team) => (
        <li key={team.id} className="border-b">
          <AppLink
            href={teamPath(team.id)}
            className="block truncate p-3 text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {team.name}
          </AppLink>
        </li>
      ))}
    </ul>
  );
}
