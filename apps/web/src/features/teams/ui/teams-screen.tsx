"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { FloatingActionLink } from "@/components/floating-action-link";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { NEW_TEAM_PATH, teamPath } from "@/routes";
import type { TeamSummary } from "../domain/team";
import { TeamBody, TeamLoadState } from "./team-load-state";
import { TeamsListSkeleton } from "./team-skeletons";
import { useTeamCommands } from "./teams-context";
import { useTeamData } from "./use-team-screen";
import { UserNameEditor } from "./user-name-gate";

const HEADING_ID = "joined-teams-heading";

// チームの一覧の画面。自分のユーザー名と、所属するチームの一覧だけを持つ。
export function TeamsScreen() {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const { result, retry } = useTeamData(commands.loadTeams);
  return (
    <ScreenFrame title={t("title")}>
      <TeamBody className="pb-24">
        <UserNameEditor />
        <section aria-labelledby={HEADING_ID} className="flex flex-1 flex-col">
          <SectionHeading id={HEADING_ID}>
            {t("joinedTeamsHeading")}
          </SectionHeading>
          {result?.status === "ok" ? (
            <TeamList teams={result.data} />
          ) : (
            <TeamLoadState
              status={result?.status ?? null}
              loading={<TeamsListSkeleton />}
              onRetry={retry}
            />
          )}
        </section>
      </TeamBody>
      <FloatingActionLink href={NEW_TEAM_PATH}>
        {t("addTeam")}
      </FloatingActionLink>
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
          <Link
            href={teamPath(team.id)}
            className="block truncate p-3 text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {team.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}
