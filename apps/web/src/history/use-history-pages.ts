"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { FetchResult } from "@/action";
import type { History } from "./history";
import { useHistory } from "./history-context";
import type { HistoryInput } from "./input";
import { appendHistoryPage, type HistoryPage } from "./list";

// 取得の失敗。retrying: 失敗を表示したまま取り直している間。
type Failed = { status: "offline" | "error"; retrying: boolean };

// 先頭のページの状態。成功のときは連結したページを持つ。
export type PagesView =
  | { status: "loading" }
  | { status: "ok"; data: HistoryPage }
  | Failed;

// 続きの取得の状態。idle: 取得していない(続きの取得を始められる)。失敗は、再試行ボタンだけが取り直す。
export type MoreStatus = { status: "idle" } | { status: "loading" } | Failed;

// 取得の組(key)ごとに持つ、先頭のページの状態と続きの状態。
type Pages = {
  key: string;
  view: PagesView;
  more: MoreStatus;
};

type Options = {
  // 適用した条件。
  input: HistoryInput;
  // URLに戻りの印があるか(画面がURLの検索部から読む)。印があれば「戻った」、無ければ「開いた」。
  marked: boolean;
  // 一覧のスクロールの入れ物。
  scrollRef: RefObject<HTMLElement | null>;
};

const LOADING: Omit<Pages, "key"> = {
  view: { status: "loading" },
  more: { status: "idle" },
};

function pagesViewOf(result: FetchResult<HistoryPage>): PagesView {
  return result.status === "ok" ? result : { ...result, retrying: false };
}

function moreStatusOf(result: FetchResult<unknown>): MoreStatus {
  return result.status === "ok"
    ? { status: "idle" }
    : { ...result, retrying: false };
}

// 取り直しを始めた後の状態。失敗を表示していれば残し、そうでなければ取得中にする。
function restarted<S extends { status: string }>(
  status: S | Failed,
): Failed | { status: "loading" } {
  return status.status === "offline" || status.status === "error"
    ? { status: status.status, retrying: true }
    : { status: "loading" };
}

type Latest = Pick<Options, "input"> & {
  pages: Pages;
};

// 履歴のページの取得、連結、再試行、続きの自動の取得、戻ったときの表示の記憶を扱う。
// 先頭のページは、条件の変更、`restart`、履歴の項目で開いたとき(URLに戻りの印が無いとき)に、表示済みを捨てて取得中から始める。失敗の再試行だけは、失敗の表示を残して取り直す。
export function useHistoryPages(options: Options) {
  const { input, marked, scrollRef } = options;
  const history = useHistory();
  const [run, setRun] = useState(0);
  const [state, setState] = useState<Pages>({ key: "", ...LOADING });
  const [tail, setTail] = useState<HTMLElement | null>(null);

  const key = `${run}|${JSON.stringify(input)}`;
  // 取得の組が替わった直後の描画は、前の内容を見せず取得中にする。
  const pages: Pages = state.key === key ? state : { key, ...LOADING };
  const latest = useRef<Latest>({ input, pages });
  latest.current = { input, pages };
  // 古い取得の結果を捨てるための世代。取得の組が替わるたびに進める(離れた後の結果は、外れた画面の状態への設定で何も起きない)。
  const generation = useRef(0);
  const restorable = useRef(marked);
  const pendingScroll = useRef<number | null>(null);
  const opened = useRef(false);

  // 表示済みを捨てて、先頭から取得し直す。
  const restart = useCallback(() => setRun((n) => n + 1), []);

  // 今の条件の先頭のページを取得する。
  const loadFirst = useCallback(() => {
    generation.current += 1;
    const gen = generation.current;
    const { input: current, pages: at } = latest.current;
    void history.loadPage(current, null).then((result) => {
      if (generation.current !== gen) return;
      setState({ key: at.key, ...LOADING, view: pagesViewOf(result) });
    });
  }, [history]);

  // 先頭のページの失敗の再試行。
  const retry = useCallback(() => {
    const { pages: at } = latest.current;
    setState({ ...at, view: restarted(at.view) });
    loadFirst();
  }, [loadFirst]);

  // 履歴の項目で開いたとき(戻りの印が無いとき)は、表示済みを捨てて先頭から取得し、自分のURLに印を付ける。
  useEffect(() => {
    if (marked) {
      opened.current = true;
      return;
    }
    restorable.current = false;
    if (opened.current) restart();
    opened.current = true;
    history.markReturn();
  }, [marked, history, restart]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 取得するのは取得の組が替わったときだけで、最新の値はrefから読む
  useEffect(() => {
    const snapshot = restorable.current ? history.recall() : null;
    restorable.current = false;
    if (snapshot) {
      // 戻ったときは取得せず、記憶の表示を使う。
      pendingScroll.current = snapshot.scrollTop;
      setState({
        key,
        view: { status: "ok", data: snapshot.page },
        more: { status: "idle" },
      });
      return;
    }
    // 取得し直すときは、戻したときのスクロールの位置を使わない。
    pendingScroll.current = null;
    loadFirst();
  }, [key]);

  // 先頭のページがオフラインで、取り直していない間は、通信の復帰で取り直す。
  const awaiting = pages.view.status === "offline" && !pages.view.retrying;
  useEffect(() => {
    if (!awaiting) return;
    return history.whenOnline(retry);
  }, [awaiting, retry, history]);

  // 続きの取得は、先頭のページが成功し、続きがあるときだけ始まる。
  const startMore = useCallback(() => {
    const { input: current, pages: at } = latest.current;
    const base = (at.view as { data: HistoryPage }).data;
    const gen = generation.current;
    setState({ ...at, more: restarted(at.more) });
    void history.loadPage(current, base.after).then((result) => {
      if (generation.current !== gen) return;
      setState({
        key: at.key,
        view:
          result.status === "ok"
            ? { status: "ok", data: appendHistoryPage(base, result.data) }
            : at.view,
        more: moreStatusOf(result),
      });
    });
  }, [history]);

  const canLoadMore =
    pages.view.status === "ok" &&
    pages.view.data.after !== null &&
    pages.more.status === "idle";

  // 一覧の末尾が、スクロールの入れ物の下端から入れ物の高さ分の距離に入ると、続きを取得する。
  // 取得の成功後も末尾がその距離にあれば、監視を作り直した最初の通知で続けて取得する。
  useEffect(() => {
    const root = scrollRef.current;
    if (!tail || !root || !canLoadMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) startMore();
      },
      { root, rootMargin: `0px 0px ${root.clientHeight}px 0px` },
    );
    observer.observe(tail);
    return () => observer.disconnect();
  }, [tail, canLoadMore, startMore, scrollRef]);

  // 戻ったときのスクロールの位置を戻す。一覧が描かれたときに画面が呼ぶ。
  const restoreScroll = useCallback(() => {
    if (pendingScroll.current === null || !scrollRef.current) return;
    scrollRef.current.scrollTop = pendingScroll.current;
    pendingScroll.current = null;
  }, [scrollRef]);

  // 離れるとき、表示を記憶する。画面を外す直前に読む。
  useLayoutEffect(
    () => () => {
      rememberPages(history, latest.current, scrollRef.current?.scrollTop ?? 0);
    },
    [history, scrollRef],
  );

  return {
    view: pages.view,
    more: pages.more,
    retry,
    restart,
    retryMore: startMore,
    restoreScroll,
    tailRef: setTail,
  };
}

// 先頭のページが成功していれば、連結したページとスクロールの位置を記憶し、成功していなければ記憶を消す。
function rememberPages(
  history: Pick<History, "remember">,
  { pages }: Latest,
  scrollTop: number,
): void {
  if (pages.view.status !== "ok") {
    history.remember(null);
    return;
  }
  history.remember({
    page: pages.view.data,
    scrollTop,
  });
}
