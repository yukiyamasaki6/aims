import { useTranslations } from "next-intl";
import { JoinFlow } from "@/invitation";
import { ROUNDS_PATH, roundPath } from "@/routes";
import { AppLink, BACK_CONTROL_CLASS, BackIcon } from "@/shell";
import { buttonVariants, cn } from "@/ui";
import { roundJoinKeyOf } from "./membership";
import { useMembership } from "./membership-context";

// 招待のURLのコードのラウンドを確かめて参加する。参加の後は、自分の射手の番号を決める(`?assign=1`)詳細へ移る。
export function RoundJoinScreen() {
  const t = useTranslations("rounds");
  const membership = useMembership();
  return (
    <JoinFlow
      title={t("joinRound")}
      back={
        <AppLink
          href={ROUNDS_PATH}
          aria-label={t("back")}
          className={BACK_CONTROL_CLASS}
        >
          <BackIcon />
        </AppLink>
      }
      arrivalKeyOf={roundJoinKeyOf}
      lookup={membership.lookupInvite}
      join={membership.join}
      whenOnline={membership.whenOnline}
      joinedPathOf={(roundId) => roundPath(roundId, undefined, true)}
      nameDescription={t("nameSetupForJoin")}
      rows={[
        {
          label: t("roundName"),
          value: (round) =>
            round.name || (
              <span className="text-muted-foreground">{t("joinNoName")}</span>
            ),
        },
        { label: t("joinTargetDate"), value: (round) => round.date },
        {
          label: t("joinTargetOwners"),
          value: (round) => round.ownerNames.join(t("historyOwnerSeparator")),
        },
      ]}
      note={t("joinNote")}
      exit={
        <AppLink
          href={ROUNDS_PATH}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {t("toHome")}
        </AppLink>
      }
    />
  );
}
