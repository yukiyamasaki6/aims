"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { type InviteCode, InviteDialog } from "@/invitation";
import { NameFirst } from "@/profile";
import { roundInvitePath } from "@/routes";
import { ROUND_INVITE_PERIODS } from "./invite-periods";
import { useMembership } from "./membership-context";

// ラウンドの招待のダイアログ(所有者だけが開く)。コードは端末の写しの値を即座に出し、開いたときと発行・無効化の成功の後に、写しを裏で取り直す。発行にはユーザー名が要るので、開く前に`NameFirst`が決めさせる。
export function RoundInviteDialog({
  roundId,
  invite,
  onClose,
}: {
  roundId: string;
  // 端末の写しの招待コード。発行していなければnull。
  invite: InviteCode | null;
  onClose: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <NameFirst description={t("nameSetupForInvite")} onCancel={onClose}>
      <InviteContent roundId={roundId} invite={invite} onClose={onClose} />
    </NameFirst>
  );
}

function InviteContent({
  roundId,
  invite,
  onClose,
}: {
  roundId: string;
  invite: InviteCode | null;
  onClose: () => void;
}) {
  const t = useTranslations("rounds");
  const membership = useMembership();
  // 開いたときの取り直し。結果は表示せず、届いた内容は画面の状態に反映される。
  useEffect(
    () => membership.whenOnline(() => void membership.load(roundId)),
    [membership, roundId],
  );
  return (
    <InviteDialog
      title={t("invite")}
      description={t("inviteNote")}
      shareText={t("inviteShareText")}
      invite={invite}
      periods={ROUND_INVITE_PERIODS}
      pathOf={roundInvitePath}
      issue={(seconds) => membership.issueCode(roundId, seconds)}
      invalidate={() => membership.deleteCode(roundId)}
      onChanged={() => void membership.load(roundId)}
      onClose={onClose}
    />
  );
}
