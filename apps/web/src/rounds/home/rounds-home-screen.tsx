"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { InviteCodeDialog } from "@/invitation";
import { NEW_ROUND_PATH, roundInvitePath } from "@/routes";
import {
  FloatingActionLink,
  FloatingActions,
  FloatingJoinButton,
  ScreenFrame,
} from "@/shell";
import { SectionHeading } from "@/ui";
import { useLocalList } from "../ledger";
import { useRoundCardLeave } from "../membership";
import { RoundCards, RowNotice, useRoundCardDelete } from "../parts";
import { useSheetReadingAction } from "../sheet-reading";
import { useRoundStart } from "../start";
import { homeRoundsOf } from "./home-rounds";

// ホーム(/rounds)。端末の記録の入力中のラウンドだけを出し、履歴の取得も同期の完了も待たず、取得を起こさない(一覧の購読は取得を始めない)。
// 最近の活動は入口が渡し、入力中のラウンドの下に置く。
// カードから削除・外れると、記録の持ち主の一覧からすぐ外れ、画面は描き直すだけで、自分では除かない。
export function RoundsHomeScreen({
  recentActivity,
}: {
  recentActivity?: ReactNode;
}) {
  const t = useTranslations("rounds");
  const [joining, setJoining] = useState(false);
  const rounds = homeRoundsOf(useLocalList());
  const { requestDelete, dialog: deleteDialog } = useRoundCardDelete();
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave();
  // 写真から記録するカメラのボタンは、用意が終わった端末にだけ出る。案内は、操作の上に出る。
  const camera = useSheetReadingAction({
    start: useRoundStart().startFromSheet,
  });

  return (
    <ScreenFrame title={t("homeTitle")}>
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-xl flex-col gap-6 px-8 pt-4 pb-44">
          <section>
            <SectionHeading>{t("homeInProgressHeading")}</SectionHeading>
            {rounds !== null &&
              (rounds.length === 0 ? (
                <RowNotice>{t("homeEmpty")}</RowNotice>
              ) : (
                <RoundCards
                  rounds={rounds}
                  onDelete={requestDelete}
                  onLeave={requestLeave}
                />
              ))}
          </section>
          {recentActivity}
          {deleteDialog}
          {leaveDialog}
        </main>
      </div>

      <FloatingActions>
        <FloatingJoinButton onClick={() => setJoining(true)}>
          {t("joinRound")}
        </FloatingJoinButton>
        {camera.notice}
        <div className="flex items-center gap-3">
          {camera.button}
          <FloatingActionLink href={NEW_ROUND_PATH} data-testid="new-round-fab">
            {t("newRoundLabel")}
          </FloatingActionLink>
        </div>
      </FloatingActions>
      {joining && (
        <InviteCodeDialog
          open
          onOpenChange={setJoining}
          title={t("joinRound")}
          pathOf={roundInvitePath}
        />
      )}
    </ScreenFrame>
  );
}
