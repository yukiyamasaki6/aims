"use client";

import { useTranslations } from "next-intl";
import { type InviteCode, InviteDialog } from "@/invitation";
import { teamInvitePath } from "@/routes";
import { TEAM_INVITE_PERIODS } from "./invite-periods";
import { useTeams } from "./teams-context";

// チームの招待のダイアログ。コードは、チームの画面が読み込んだ値を出す。発行・無効化の成功は、応答のコードを表示し、チームの画面を読み直す。
export function TeamInviteDialog({
  teamId,
  invite,
  onChanged,
  onClose,
}: {
  teamId: string;
  invite: InviteCode | null;
  onChanged: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  return (
    <InviteDialog
      title={t("invite")}
      description={t("inviteNote")}
      shareText={t("inviteShareText")}
      invite={invite}
      periods={TEAM_INVITE_PERIODS}
      pathOf={teamInvitePath}
      issue={(seconds) => teams.issueInviteCode(teamId, seconds)}
      invalidate={() => teams.deleteInviteCode(teamId)}
      onChanged={onChanged}
      onClose={onClose}
    />
  );
}
