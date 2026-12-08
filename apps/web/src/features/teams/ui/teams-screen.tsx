"use client";

import { useTranslations } from "next-intl";
import { AppLink } from "@/components/app-link";
import { FloatingActionLink } from "@/components/floating-action-link";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { NEW_TEAM_PATH, teamPath } from "@/routes";
import type { TeamFailure, TeamResult, TeamSummary } from "../domain/team";
import { TeamBody, TeamLoading, TeamLoadState } from "./team-load-state";
import { TeamsScreenSkeleton } from "./team-skeletons";
import { useTeamCommands } from "./teams-context";
import { useTeamData } from "./use-team-screen";
import { UserNameEditor, useUserName } from "./user-name";

function failureOf(result: TeamResult<unknown> | null): TeamFailure | null {
  return result !== null && result.status !== "ok" ? result.status : null;
}

const HEADING_ID = "joined-teams-heading";

// チームの一覧の画面。自分のユーザー名と、所属するチームの一覧だけを持つ。ユーザー名とチームの一覧を読み終えるまで、本文全体のスケルトン1つを出し、読み終えてから全体を出す。
export function TeamsScreen() {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const name = useUserName();
  const { result, retry } = useTeamData(commands.loadTeams);
  // どちらかが読み込めなければ、失敗にする。両方が読み込めるまで、本文全体のスケルトンを出す。
  const failure = failureOf(name.result) ?? failureOf(result);
  return (
    <ScreenFrame title={t("title")}>
      <TeamBody className="pb-24">
        {failure !== null ? (
          <TeamLoadState
            status={failure}
            onRetry={() => {
              name.retry();
              retry();
            }}
          />
        ) : name.result === null ||
          result === null ||
          result.status !== "ok" ? (
          <TeamLoading>
            <TeamsScreenSkeleton />
          </TeamLoading>
        ) : (
          <>
            <UserNameEditor
              userName={name.userName}
              changeUserName={name.changeUserName}
            />
            <section
              aria-labelledby={HEADING_ID}
              className="flex flex-1 flex-col"
            >
              <SectionHeading id={HEADING_ID}>
                {t("joinedTeamsHeading")}
              </SectionHeading>
              <TeamList teams={result.data} />
            </section>
          </>
        )}
      </TeamBody>
      {name.result?.status === "ok" && result?.status === "ok" && (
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
