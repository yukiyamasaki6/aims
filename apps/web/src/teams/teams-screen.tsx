import { useTranslations } from "next-intl";
import { InviteCodeForm } from "@/invitation";
import { teamInvitePath } from "@/routes";
import { ScreenFrame } from "@/shell";
import { SectionHeading } from "@/ui";
import { TeamCreateForm } from "./team-create-form";
import { TeamBody } from "./team-layout";

// 参加と作成の入力の画面。招待コードとチーム名の欄を、ダイアログを開かずに入力できる形で持つ。
export function TeamsScreen() {
  const t = useTranslations("teams");
  return (
    <ScreenFrame title={t("joinTeam")}>
      <TeamBody>
        <p className="text-sm">{t("sharingNote")}</p>
        <section>
          <SectionHeading>{t("joinByCodeHeading")}</SectionHeading>
          <InviteCodeForm pathOf={teamInvitePath} />
          <p className="mt-3 text-muted-foreground text-sm">
            {t("joinByCodeNote")}
          </p>
        </section>
        <section>
          <SectionHeading>{t("createTeam")}</SectionHeading>
          <TeamCreateForm />
          <p className="mt-3 text-muted-foreground text-sm">
            {t("createTeamNote")}
          </p>
        </section>
      </TeamBody>
    </ScreenFrame>
  );
}
