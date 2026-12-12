"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { InviteCodeDialog } from "@/invitation";
import { NameFirst } from "@/profile";
import { NEW_ROUND_PATH, roundInvitePath } from "@/routes";
import {
  FloatingActionLink,
  FloatingActions,
  FloatingJoinButton,
  ScreenFrame,
  useAppFollow,
} from "@/shell";
import { SectionHeading, useHydrated } from "@/ui";
import { useLocalList } from "../ledger";
import { useRoundCardLeave } from "../membership";
import { RoundCards, RowNotice, useRoundCardDelete } from "../parts";
import { homeRoundsOf } from "./home-rounds";

// ホーム(/rounds)。端末の記録の入力中のラウンドだけを出し、履歴の取得も同期の完了も待たず、取得を起こさない(一覧の購読は取得を始めない)。
// カードから削除・外れると、記録の持ち主の一覧からすぐ外れ、画面は描き直すだけで、自分では除かない。
export function RoundsHomeScreen() {
  const t = useTranslations("rounds");
  const hydrated = useHydrated();
  const [joining, setJoining] = useState(false);
  const follow = useAppFollow();
  const rounds = homeRoundsOf(useLocalList());
  const { requestDelete, dialog: deleteDialog } = useRoundCardDelete();
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave();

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
                  origin="home"
                  onDelete={requestDelete}
                  onLeave={requestLeave}
                />
              ))}
          </section>
          {deleteDialog}
          {leaveDialog}
        </main>
      </div>

      <FloatingActions>
        <FloatingJoinButton
          data-hydrated={hydrated}
          onClick={() => setJoining(true)}
        >
          {t("joinRound")}
        </FloatingJoinButton>
        <FloatingActionLink
          href={NEW_ROUND_PATH}
          data-hydrated={hydrated}
          data-testid="new-round-fab"
        >
          {t("newRoundLabel")}
        </FloatingActionLink>
      </FloatingActions>
      {joining && (
        <NameFirst
          description={t("nameSetupForJoin")}
          onCancel={() => setJoining(false)}
        >
          <InviteCodeDialog
            open
            onOpenChange={setJoining}
            title={t("joinRound")}
            onSubmit={(code) => follow?.(roundInvitePath(code), false)}
          />
        </NameFirst>
      )}
    </ScreenFrame>
  );
}
