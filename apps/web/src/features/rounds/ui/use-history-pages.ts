"use client";

import { useSearchParams } from "next/navigation";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ROUNDS_HISTORY_RETURN_PATH } from "@/routes";
import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { HistoryPagesMemory } from "../application/history-pages-memory";
import type { FetchView } from "../domain/fetch-status";
import type { HistoryPeople } from "../domain/history-people";
import type { HistoryInput } from "../domain/history-view-state";
import { appendRoundsList, type LoadedRoundsList } from "../domain/round-list";
import { isHistoryReturn } from "../domain/round-routes";
import { useRoundProcedures } from "./rounds-context";

// 続きの取得の状態。idle: 取得していない(続きの取得を始められる)。offline・error: 失敗。再試行ボタンだけが取り直す。
export type MoreStatus =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "offline" }
  | { status: "error" };

// 取得の組(key)ごとに持つ、先頭のページの状態(成功のときは連結したページ)と続きの状態。
type Pages = {
  key: string;
  view: FetchView<LoadedRoundsList>;
  more: MoreStatus;
};

type Options = {
  // 保存した条件。読み終えるまでnullで、nullの間は取得しない。
  input: HistoryInput | null;
  // この画面で削除したラウンドのID。離れるときの記憶の除外するIDに含める。
  removed: ReadonlySet<string>;
  // 一覧のスクロールの入れ物。
  scrollRef: RefObject<HTMLElement | null>;
};

const LOADING: Pick<Pages, "view" | "more"> = {
  view: { status: "loading" },
  more: { status: "idle" },
};

function moreStatusOf(result: FetchResult<unknown>): MoreStatus {
  switch (result.status) {
    case "ok":
      return { status: "idle" };
    case "offline":
      return { status: "offline" };
    case "error":
      return { status: "error" };
  }
}

type Latest = Pick<Options, "input" | "removed"> & {
  pages: Pages;
  // 「チーム」「ユーザー」の選択肢。取得の前と、取得の失敗の後はnull。
  people: HistoryPeople | null;
};

// 履歴のページの取得、連結、再試行、続きの自動の取得、戻ったときの表示の記憶を扱う。
// 先頭のページと「チーム」「ユーザー」の選択肢は、条件の変更、再試行、履歴の項目で開いたとき(URLに戻りの印が無いとき)に並行して取得し、一覧は選択肢を待たない。
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 状態と、取得・記憶・監視の各効果を1つの組にする hook で、内側の関数は個々に上限内である。
export function useHistoryPages(options: Options) {
  const { input, removed, scrollRef } = options;
  const { whenOnline, historyPagesMemory, historyLoading } =
    useRoundProcedures();
  const marked = isHistoryReturn(useSearchParams().toString());
  const [run, setRun] = useState(0);
  const [state, setState] = useState<Pages>({ key: "", ...LOADING });
  const [people, setPeople] = useState<HistoryPeople | null>(null);
  const [tail, setTail] = useState<HTMLElement | null>(null);

  const key = `${run}|${input ? JSON.stringify(input) : ""}`;
  // 取得の組が替わった直後の描画は、前の内容を見せず取得中にする。
  const pages: Pages = state.key === key ? state : { key, ...LOADING };
  const values: Latest = { input, pages, removed, people };
  const latest = useRef(values);
  latest.current = values;
  // 古い取得の結果を捨てるための世代。取得の組が替わる・離れるたびに進める。
  const generation = useRef(0);
  const restorable = useRef(marked);
  const pendingScroll = useRef<number | null>(null);
  const opened = useRef(false);

  const retry = useCallback(() => setRun((n) => n + 1), []);

  // 履歴の項目で開いたとき(戻りの印が無いとき)は、表示済みを捨てて先頭から取得し、自分のURLに印を付ける。
  // `null`を渡す: 現在の`window.history.state`を渡すと、Next.jsは内部の印を見て置き換えを取り込まない。
  // 今のURLのハッシュ(設定パネルの表示)を保つ。落とすと、ハッシュ付きで開いた履歴で設定パネルが閉じる。
  useEffect(() => {
    if (marked) {
      opened.current = true;
      return;
    }
    restorable.current = false;
    if (opened.current) setRun((n) => n + 1);
    opened.current = true;
    window.history.replaceState(
      null,
      "",
      ROUNDS_HISTORY_RETURN_PATH + window.location.hash,
    );
  }, [marked]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 取得するのは取得の組が替わったときだけで、最新の値はrefから読む
  useEffect(() => {
    generation.current += 1;
    if (input === null) return;
    const gen = generation.current;
    const apply = (result: FetchResult<LoadedRoundsList>) => {
      if (generation.current !== gen) return;
      setState({ key, view: result, more: { status: "idle" } });
    };
    const snapshot = restorable.current ? historyPagesMemory.read() : null;
    restorable.current = false;
    if (snapshot) {
      // 戻ったときは取得せず、記憶の表示に、端末の記録の削除済みを足して使う。
      setPeople(snapshot.people);
      void historyLoading.readDeleted().then((deleted) => {
        pendingScroll.current = snapshot.scrollTop;
        apply({
          status: "ok",
          data: {
            ...snapshot.list,
            deleted: new Set([...snapshot.list.deleted, ...deleted]),
          },
        });
      });
      return;
    }
    void historyLoading.loadPeople().then((result) => {
      if (generation.current !== gen) return;
      setPeople(result.status === "ok" ? result.data : null);
    });
    void historyLoading.loadList(input, null).then(apply);
  }, [key]);

  // 先頭のページがオフラインの間は、通信の復帰で取り直す。
  const firstOffline = pages.view.status === "offline";
  useEffect(() => {
    if (!firstOffline) return;
    return whenOnline(retry);
  }, [firstOffline, retry, whenOnline]);

  // 続きの取得は、先頭のページが成功し、続きがあるときだけ始まる。
  const startMore = useCallback(() => {
    const { input: current, pages: at } = latest.current;
    const base = (at.view as { data: LoadedRoundsList }).data;
    const gen = generation.current;
    // 次の描画の前に監視が続けて通知しても、2つ目の取得を始めないよう、最新の値にも取得中を写す。
    latest.current = {
      ...latest.current,
      pages: { ...at, more: { status: "loading" } },
    };
    setState((prev) =>
      prev.key === at.key ? { ...prev, more: { status: "loading" } } : prev,
    );
    void historyLoading
      .loadList(current as HistoryInput, base.after)
      .then((result) => {
        if (generation.current !== gen) return;
        setState((prev) =>
          prev.key === at.key && prev.view.status === "ok"
            ? {
                ...prev,
                view:
                  result.status === "ok"
                    ? {
                        status: "ok",
                        data: appendRoundsList(prev.view.data, result.data),
                      }
                    : prev.view,
                more: moreStatusOf(result),
              }
            : prev,
        );
      });
  }, [historyLoading]);

  const canLoadMore =
    pages.view.status === "ok" &&
    pages.view.data.after !== null &&
    pages.more.status === "idle";

  const loadMore = useCallback(() => {
    if (latest.current.pages.more.status === "idle") startMore();
  }, [startMore]);

  // 一覧の末尾が、スクロールの入れ物の下端から入れ物の高さ分の距離に入ると、続きを取得する。
  // 取得の成功後も末尾がその距離にあれば、監視を作り直した最初の通知で続けて取得する。
  useEffect(() => {
    const root = scrollRef.current;
    if (!tail || !root || !canLoadMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root, rootMargin: `0px 0px ${root.clientHeight}px 0px` },
    );
    observer.observe(tail);
    return () => observer.disconnect();
  }, [tail, canLoadMore, loadMore, scrollRef]);

  // 戻ったときのスクロールの位置を戻す。一覧が描かれたときに画面が呼ぶ。
  const restoreScroll = useCallback(() => {
    if (pendingScroll.current === null || !scrollRef.current) return;
    scrollRef.current.scrollTop = pendingScroll.current;
    pendingScroll.current = null;
  }, [scrollRef]);

  // 離れるとき、先頭のページが成功していれば表示とスクロールの位置を記憶し、成功していなければ記憶を消す。画面を外す直前に読む。
  useLayoutEffect(
    () => () => {
      generation.current += 1;
      rememberPages(
        historyPagesMemory,
        latest.current,
        scrollRef.current?.scrollTop ?? 0,
      );
    },
    [historyPagesMemory, scrollRef],
  );

  return {
    view: pages.view,
    more: pages.more,
    people,
    retry,
    retryMore: startMore,
    restoreScroll,
    tailRef: setTail,
  };
}

// 先頭のページが成功していれば、表示と選択肢(取得できていなければnull)とスクロールの位置を記憶し、成功していなければ記憶を消す。
function rememberPages(
  memory: HistoryPagesMemory,
  { pages, removed, people }: Latest,
  scrollTop: number,
): void {
  if (pages.view.status !== "ok") {
    memory.clear();
    return;
  }
  const list = pages.view.data;
  memory.write({
    list: { ...list, deleted: new Set([...list.deleted, ...removed]) },
    people,
    scrollTop,
  });
}
