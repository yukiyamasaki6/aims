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
import {
  DistanceCards,
  RoundCards,
  RoundCardsSkeleton,
  type RoundListItem,
  RowNotice,
  useLocalList,
  useRoundCardDelete,
  useRoundCardLeave,
} from "@/rounds";
import { ScreenFrame } from "@/shell";
import type { People } from "@/teams";
import { FetchState, useHydrated } from "@/ui";
import { useHistory } from "./history-context";
import { HistoryControls } from "./history-controls";
import { HistoryExportDialog } from "./history-export";
import { HistoryFilterForm } from "./history-filter-form";
import { HistoryFilterPanel } from "./history-filter-panel";
import { HistoryFilterTags } from "./history-filter-tags";
import type { HistoryInput } from "./input";
import {
  type HistoryListItem,
  isDistanceListItem,
  isHistoryReturn,
  visibleItemsOf,
} from "./list";
import { type MoreStatus, useHistoryPages } from "./use-history-pages";

// 履歴。サーバーで完了と記録されたラウンドを、ページごとに取得して表示する。取得の成功時だけラウンドを出す。
export function HistoryScreen() {
  return (
    <Suspense
      fallback={
        <HistoryFrame>
          <RoundCardsSkeleton />
        </HistoryFrame>
      }
    >
      <HistoryScreenBody />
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
  people?: People | null;
  onApply?: (input: HistoryInput) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const t = useTranslations("rounds");
  const panelId = useId();
  const { open, formKey, close, toggle, restart } = useHistoryFilter();
  const apply = (next: HistoryInput) => onApply?.(next);
  // 水和の後に目印を付ける(E2Eが`page.goto`の直後の操作の前に待つ)。
  const hydrated = useHydrated();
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
      <div
        data-hydrated={hydrated}
        className="@container flex h-full min-h-0 flex-col landscape:flex-row"
      >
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
      rounds={items.filter(
        (item): item is RoundListItem => !isDistanceListItem(item),
      )}
      origin="history"
      withOwners={withOwners}
      onDelete={onDelete}
      onLeave={onLeave}
    />
  );
}

// 一覧に出す内容。先頭のページの取得が成功し、端末の一覧を読み終えているときは項目(端末で除いた後。0件もありうる)と続きの有無、それ以外は取得の状態。
// 先頭のページの取得が成功していても、端末の一覧を読み終えるまでは取得中にする。
type HistoryContent =
  | { rounds: HistoryListItem[]; hasMore: boolean; rest: null }
  | { rounds: null; rest: { status: "loading" | "offline" | "error" } };

function contentOf(
  pages: ReturnType<typeof useHistoryPages>,
  local: ReturnType<typeof useLocalList>,
): HistoryContent {
  const { view, excluded } = pages;
  if (view.status !== "ok") return { rounds: null, rest: view };
  if (local === null) return { rounds: null, rest: { status: "loading" } };
  return {
    rounds: visibleItemsOf(view.data.items, local, excluded),
    hasMore: view.data.after !== null,
    rest: null,
  };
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
  content: HistoryContent;
  input: HistoryInput;
  more: MoreStatus;
  tailRef: (element: HTMLDivElement | null) => void;
  onRetry: () => void;
  onRetryMore: () => void;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  const t = useTranslations("rounds");
  if (content.rest) {
    return (
      <FetchState
        view={content.rest}
        onRetry={onRetry}
        loading={<RoundCardsSkeleton />}
      />
    );
  }
  const { rounds, hasMore } = content;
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

// 適用した条件。最初の描画で記憶から読み、検索のたびに記憶へ書く。
// 記憶はブラウザでだけ読める。呼ぶ画面は静的な枠に描かれない(Suspenseの内側で、先にURLの検索部を読む)。
function useAppliedInput() {
  const history = useHistory();
  const [input, setInput] = useState(history.readInput);
  const applyInput = (next: HistoryInput) => {
    setInput(next);
    history.writeInput(next);
  };
  return { input, applyInput };
}

function HistoryScreenBody() {
  // URLの検索部はブラウザでだけ読める。静的な枠の生成はここで止まり、代替表示を残す(この後の条件の記憶もブラウザでだけ読む)。
  const marked = isHistoryReturn(useSearchParams().toString());
  const scrollRef = useRef<HTMLDivElement>(null);
  const local = useLocalList();
  const { input, applyInput } = useAppliedInput();
  const pages = useHistoryPages({
    input,
    marked,
    deleted: local?.deleted ?? null,
    scrollRef,
  });
  // カードから削除したラウンドは、端末の一覧の削除済みに入り、表示から除かれる。
  const { requestDelete, dialog: deleteDialog } = useRoundCardDelete();
  // 抜けたラウンドは仲間のラウンドとして残る場合があるため、除かずに先頭のページから取り直す。
  const { requestLeave, dialog: leaveDialog } = useRoundCardLeave(pages.retry);
  const content = contentOf(pages, local);
  const shown = content.rest === null;
  const { restoreScroll } = pages;
  // 一覧が描かれたときに、戻ったときのスクロールの位置を戻す。
  useLayoutEffect(() => {
    if (shown) restoreScroll();
  }, [shown, restoreScroll]);

  return (
    <HistoryFrame
      input={input}
      people={pages.people}
      onApply={applyInput}
      scrollRef={scrollRef}
    >
      <div>
        <HistoryBody
          content={content}
          input={input}
          more={pages.more}
          tailRef={pages.tailRef}
          onRetry={pages.retry}
          onRetryMore={pages.retryMore}
          onDelete={requestDelete}
          onLeave={requestLeave}
        />
        {leaveDialog}
        {deleteDialog}
      </div>
    </HistoryFrame>
  );
}
