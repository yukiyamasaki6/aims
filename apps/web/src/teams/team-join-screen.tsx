import { useTranslations } from "next-intl";
import { JoinFlow } from "@/invitation";
import { TEAMS_PATH, teamPath } from "@/routes";
import { AppLink } from "@/shell";
import { buttonVariants, cn } from "@/ui";
import { teamJoinKeyOf } from "./team";
import { BackToTeams } from "./team-layout";
import { useTeams } from "./teams-context";

// 招待のURLのコードのチームを確かめて参加する。
export function TeamJoinScreen() {
  const t = useTranslations("teams");
  const teams = useTeams();
  return (
    <JoinFlow
      title={t("joinTeam")}
      back={<BackToTeams />}
      arrivalKeyOf={teamJoinKeyOf}
      lookup={teams.lookupInvite}
      join={teams.joinTeam}
      whenOnline={teams.whenOnline}
      joinedPathOf={teamPath}
      nameDescription={t("nameSetupForJoin")}
      rows={[
        { label: t("teamName"), value: (team) => team.name },
        {
          label: t("joinTargetAdmins"),
          value: (team) => team.adminNames.join(t("joinAdminSeparator")),
        },
        {
          label: t("members"),
          value: (team) =>
            t("memberCount", { count: String(team.memberCount) }),
        },
      ]}
      note={t("joinNote")}
      exit={
        <AppLink
          href={TEAMS_PATH}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {t("toList")}
        </AppLink>
      }
    />
  );
}
