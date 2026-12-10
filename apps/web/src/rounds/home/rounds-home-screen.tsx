"use client";

import { useTranslations } from "next-intl";
import { NEW_ROUND_PATH } from "@/routes";
import { FloatingActionLink, ScreenFrame } from "@/shell";
import { SectionHeading, useHydrated } from "@/ui";
import { useLocalList } from "../ledger";
import { useRoundCardLeave } from "../membership";
import { RoundCards, RowNotice, useRoundCardDelete } from "../parts";
import { homeRoundsOf } from "./home-rounds";

// ホーム(/rounds)。端末の記録の入力中のラウンドだけを出し、履歴の取得も同期の完了も待たず、取得を起こさない(R-A10。一覧の購読は取得を始めない)。
// カードから削除・外れると、記録の持ち主の一覧からすぐ外れ、画面は描き直すだけで、自分では除かない。
export function RoundsHomeScreen() {
  const t = useTranslations("rounds");
  const hydrated = useHydrated();
  const rounds = homeRoundsOf(useLocalList());
  const { requestDelete, dialog: deleteDialog } = useRoundCardDelete();
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave();

  return (
    <ScreenFrame title={t("homeTitle")}>
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-xl flex-col gap-6 px-8 pt-4 pb-24">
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

      <FloatingActionLink
        href={NEW_ROUND_PATH}
        data-hydrated={hydrated}
        data-testid="new-round-fab"
      >
        {t("newRoundLabel")}
      </FloatingActionLink>
    </ScreenFrame>
  );
}
