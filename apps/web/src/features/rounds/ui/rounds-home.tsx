"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FloatingActionLink } from "@/components/floating-action-link";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { useHydrated } from "@/hooks/use-hydrated";
import { NEW_ROUND_PATH } from "@/routes";
import { homeView } from "../domain/rounds-list-view";
import { RoundCards, RowNotice } from "./round-cards";
import { RoundDeleteDialog, useRoundDelete } from "./round-delete";
import { useRoundCardLeave } from "./round-leave-dialog";
import { useLocalRoundsList } from "./use-local-rounds-list";

// ホーム。端末の記録の入力中のラウンドだけを表示し、履歴の取得も同期の完了も待たない。
export function RoundsHome() {
  const t = useTranslations("rounds");
  const headingId = useId();
  const hydrated = useHydrated();
  const local = useLocalRoundsList();
  const { removed, remove, target, requestDelete, cancel, confirmDelete } =
    useRoundDelete();
  // 抜けたラウンドは、端末のベースの取り直しに失敗しても、一覧から除く。
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave(remove);
  const rounds = homeView(local, removed);

  return (
    <ScreenFrame title={t("homeTitle")}>
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-xl flex-col gap-6 px-8 pt-4 pb-24">
          <section aria-labelledby={headingId}>
            <SectionHeading id={headingId}>
              {t("homeInProgressHeading")}
            </SectionHeading>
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

          {leaveDialog}
          <RoundDeleteDialog
            target={target}
            onCancel={cancel}
            onConfirm={confirmDelete}
          />
        </main>
      </div>

      <NewRoundLink hydrated={hydrated} />
    </ScreenFrame>
  );
}

function NewRoundLink({ hydrated }: { hydrated: boolean }) {
  const t = useTranslations("rounds");
  return (
    <FloatingActionLink
      href={NEW_ROUND_PATH}
      data-hydrated={hydrated}
      data-testid="new-round-fab"
    >
      {t("newRoundLabel")}
    </FloatingActionLink>
  );
}
