"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  RoundCards,
  type RoundListItem,
  RowLink,
  RowNotice,
  useLocalList,
  useRoundCardDelete,
  useRoundCardLeave,
} from "@/rounds";
import { ROUNDS_HISTORY_PATH, teamPath } from "@/routes";
import {
  FetchState,
  SectionHeading,
  useFetchResult,
  WaitingSpinner,
} from "@/ui";
import { useHistory } from "./history-context";
import { DEFAULT_HISTORY_INPUT } from "./input";
import { isDistanceListItem, visibleItemsOf } from "./list";

const RECENT_SIZE = 5;

// ホームとチームの詳細の最近の活動。点数一覧の既定の条件(チームでは、そのチームと全てのメンバー)の先頭の5件を、表示のたびに取得する。
// teamはホームではnull。`HistoryProvider`と`RoundsProvider`の内側で描く。
export function RecentActivity({
  team,
}: {
  team: { id: string; memberIds: string[] } | null;
}) {
  const t = useTranslations("rounds");
  const history = useHistory();
  const local = useLocalList();
  const input = team
    ? { ...DEFAULT_HISTORY_INPUT, teamId: team.id, ownerIds: team.memberIds }
    : DEFAULT_HISTORY_INPUT;
  const { view, retrying, reload } = useFetchResult(
    () => history.loadPage(input, null, RECENT_SIZE),
    history.whenOnline,
  );
  const { requestDelete, dialog: deleteDialog } = useRoundCardDelete();
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave();

  // 変更の受け付けがあるか、条件(チームのメンバー)が変われば、前の表示を残して取り直す。表示の開始時の取得とは重ねない。
  const accepted = useSyncExternalStore(
    history.accepted.watch,
    history.accepted.count,
    history.accepted.count,
  );
  const key = `${accepted}|${JSON.stringify(input)}`;
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    reload();
  }, [key, reload]);

  const content = () => {
    if (view.status === "offline" || view.status === "error")
      return <FetchState view={view} retrying={retrying} onRetry={reload} />;
    if (view.status === "loading" || local === null)
      return <WaitingSpinner waiting />;
    // 既定の条件はラウンド単位なので、距離の項目は無い。
    const rounds = visibleItemsOf(view.data.items, local).filter(
      (item): item is RoundListItem => !isDistanceListItem(item),
    );
    const hasMore = view.data.after !== null;
    if (rounds.length === 0 && !hasMore)
      return <RowNotice>{t("historyEmpty")}</RowNotice>;
    return (
      <>
        <RoundCards
          rounds={rounds}
          from={team ? teamPath(team.id) : undefined}
          withOwners={team !== null}
          onDelete={requestDelete}
          onLeave={requestLeave}
        />
        {hasMore && (
          <RowLink
            href={ROUNDS_HISTORY_PATH}
            // 点数一覧は、保存した条件で先頭から取得する。別のタブで開く押下でも、このタブに前の条件の記憶が残らないように消す。
            onClick={() => {
              history.writeInput(input);
              history.remember(null);
            }}
          >
            {t("recentActivityMore")}
          </RowLink>
        )}
      </>
    );
  };

  return (
    <section>
      <SectionHeading>{t("recentActivityHeading")}</SectionHeading>
      {content()}
      {deleteDialog}
      {leaveDialog}
    </section>
  );
}
