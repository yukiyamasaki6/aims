"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  type RefObject,
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FetchState } from "@/components/fetch-state";
import { ScreenFrame } from "@/components/screen-frame";
import type { HistoryPeople } from "../domain/history-people";
import type { HistoryInput } from "../domain/history-view-state";
import {
  type HistoryListItem,
  isDistanceListItem,
  isRoundListItem,
  type RoundListItem,
} from "../domain/round-list";
import { isHistoryReturn } from "../domain/round-routes";
import { historyView } from "../domain/rounds-list-view";

import { HistoryControls } from "./history-controls";
import { HistoryExportDialog } from "./history-export";
import { HistoryFilterForm } from "./history-filter-form";
import { HistoryFilterPanel } from "./history-filter-panel";
import { HistoryFilterTags } from "./history-filter-tags";
import {
  DistanceCards,
  RoundCards,
  RoundCardsSkeleton,
  RowNotice,
} from "./round-cards";
import { RoundDeleteDialog, useRoundDelete } from "./round-delete";
import { useRoundCardLeave } from "./round-leave-dialog";
import { useRoundProcedures } from "./rounds-context";
import { type MoreStatus, useHistoryPages } from "./use-history-pages";
import { useHistoryView } from "./use-history-view";
import { useLocalRoundsList } from "./use-local-rounds-list";

// 履歴。サーバーで完了と記録されたラウンドを、ページごとに取得して表示する。取得の成功時だけラウンドを出す。
export function RoundsHistory() {
  return (
    <Suspense
      fallback={
        <HistoryFrame>
          <RoundCardsSkeleton />
        </HistoryFrame>
      }
    >
      <RoundsHistoryScreen />
    </Suspense>
  );
}

// フィルターの開閉と、フォームを作り直す鍵。開くたびと、タグで条件を外したときに鍵を進め、下書きとエラーを適用済みの条件から作り直す。
function useHistoryFilter() {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const restart = () => setFormKey((key) => key + 1);
  const toggle = () => {
    if (!open) restart();
    setOpen(!open);
  };
  return { open, formKey, close: () => setOpen(false), toggle, restart };
}

// 本文だけを分割し、一覧のスクロール要素は開閉・向き変更でも保つ。フィルターのフォームは常に置き、閉じている間は操作できない。
// 条件(`input`)を持たないのは、静的な枠の代替表示だけで、出力・フィルターの操作と条件のタグを出さない。
function HistoryFrame({
  input,
  people = null,
  onApply,
  scrollRef,
  children,
}: {
  input?: HistoryInput;
  people?: HistoryPeople | null;
  onApply?: (input: HistoryInput) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const t = useTranslations("rounds");
  const panelId = useId();
  const { open, formKey, close, toggle, restart } = useHistoryFilter();
  const apply = (next: HistoryInput) => onApply?.(next);
  return (
    <ScreenFrame
      title={t("historyTitle")}
      trailing={
        input && (
          <>
            <HistoryExportDialog input={input} />
            <HistoryControls open={open} panelId={panelId} onToggle={toggle} />
          </>
        )
      }
    >
      <div className="@container flex h-full min-h-0 flex-col landscape:flex-row">
        <HistoryFilterPanel open={open} panelId={panelId} onClose={close}>
          {input && (
            <HistoryFilterForm
              key={formKey}
              input={input}
              people={people}
              onApply={(next) => {
                apply(next);
                // 検索を押した時点の向きで決める。縦長は閉じ、横長は開いたまま。
                if (!window.matchMedia("(orientation: landscape)").matches)
                  close();
              }}
            />
          )}
        </HistoryFilterPanel>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {input && (
            <HistoryFilterTags
              input={input}
              people={people}
              applyInput={(next) => {
                apply(next);
                restart();
              }}
            />
          )}
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
            <main className="mx-auto max-w-xl px-8 pt-4 pb-8">{children}</main>
          </div>
        </div>
      </div>
    </ScreenFrame>
  );
}

// 一覧の末尾。続きがあるときは続きの取得の状態を出す場所(自動の取得の監視の対象)、続きがなければ「以上です」。
function HistoryTail({
  hasMore,
  more,
  tailRef,
  onRetry,
}: {
  hasMore: boolean;
  more: MoreStatus;
  tailRef: (element: HTMLDivElement | null) => void;
  onRetry: () => void;
}) {
  const t = useTranslations("rounds");
  if (!hasMore) {
    return <RowNotice>{t("historyEnd")}</RowNotice>;
  }
  return (
    <div ref={tailRef}>
      {more.status !== "idle" && (
        <FetchState
          view={more}
          onRetry={onRetry}
          loading={<RoundCardsSkeleton />}
        />
      )}
    </div>
  );
}

// 履歴のカード。単位がラウンドならラウンドのカード(自分が所有者のラウンドはメニュー付き)、距離なら距離のカード(メニューなし)。
// 所有者の名前の列は、チームを選んでいるときだけ出す(選んでいなければ自分のラウンドだけで、列の伝えることがほとんど無い)。
function HistoryCards({
  input,
  items,
  onDelete,
  onLeave,
}: {
  input: HistoryInput;
  items: HistoryListItem[];
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  const withOwners = input.teamId !== null;
  if (input.unit === "distance") {
    return (
      <DistanceCards
        distances={items.filter(isDistanceListItem)}
        withOwners={withOwners}
      />
    );
  }
  return (
    <RoundCards
      rounds={items.filter(isRoundListItem)}
      origin="history"
      withOwners={withOwners}
      onDelete={onDelete}
      onLeave={onLeave}
    />
  );
}

// 一覧の本体。取得の状態、0件、カードと末尾。
function HistoryBody({
  content,
  input,
  more,
  tailRef,
  onRetry,
  onRetryMore,
  onDelete,
  onLeave,
}: {
  content: ReturnType<typeof historyView>;
  input: HistoryInput;
  more: MoreStatus;
  tailRef: (element: HTMLDivElement | null) => void;
  onRetry: () => void;
  onRetryMore: () => void;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  const t = useTranslations("rounds");
  const { rest, rounds, hasMore } = content;
  if (rest) {
    return (
      <FetchState
        view={rest}
        onRetry={onRetry}
        loading={<RoundCardsSkeleton />}
      />
    );
  }
  if (rounds.length === 0 && !hasMore) {
    return <RowNotice>{t("historyEmpty")}</RowNotice>;
  }
  return (
    <>
      <HistoryCards
        input={input}
        items={rounds}
        onDelete={onDelete}
        onLeave={onLeave}
      />
      <HistoryTail
        hasMore={hasMore}
        more={more}
        tailRef={tailRef}
        onRetry={onRetryMore}
      />
    </>
  );
}

function RoundsHistoryScreen() {
  // URLの検索部はブラウザでだけ読める。静的な枠の生成はここで止まり、代替表示を残す(この後の条件の記憶もブラウザでだけ読む)。
  const marked = isHistoryReturn(useSearchParams().toString());
  const { historyViewMemory } = useRoundProcedures();
  const scrollRef = useRef<HTMLDivElement>(null);
  const local = useLocalRoundsList();
  const { removed, target, requestDelete, cancel, confirmDelete } =
    useRoundDelete();
  const { input, applyInput } = useHistoryView(historyViewMemory);
  const { view, more, people, retry, retryMore, restoreScroll, tailRef } =
    useHistoryPages({ input, marked, removed, scrollRef });
  // 抜けたラウンドは仲間のラウンドとして残る場合があるため、除かずに先頭のページから取り直す。
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave(retry);
  const content = historyView(view, local, removed);
  const shown = content.rest === null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 一覧が描かれたときに、戻ったときのスクロールの位置を戻す
  useLayoutEffect(() => {
    if (shown) restoreScroll();
  }, [shown]);

  return (
    <HistoryFrame
      input={input}
      people={people}
      onApply={applyInput}
      scrollRef={scrollRef}
    >
      <div>
        <HistoryBody
          content={content}
          input={input}
          more={more}
          tailRef={tailRef}
          onRetry={retry}
          onRetryMore={retryMore}
          onDelete={requestDelete}
          onLeave={requestLeave}
        />

        {leaveDialog}
        <RoundDeleteDialog
          target={target}
          onCancel={cancel}
          onConfirm={confirmDelete}
        />
      </div>
    </HistoryFrame>
  );
}
