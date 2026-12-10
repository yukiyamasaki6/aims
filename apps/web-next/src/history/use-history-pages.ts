"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { FetchResult, FetchView } from "@/action";
import type { People } from "@/teams";
import type { History } from "./history";
import { useHistory } from "./history-context";
import type { HistoryInput } from "./input";
import { appendHistoryPage, type HistoryPage } from "./list";

// 続きの取得の状態。idle: 取得していない(続きの取得を始められる)。offline・error: 失敗。再試行ボタンだけが取り直す。
export type MoreStatus =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "offline" }
  | { status: "error" };

// 取得の組(key)ごとに持つ、先頭のページの状態(成功のときは連結したページ)、続きの状態、戻ったときの表示が持つ除くID。
type Pages = {
  key: string;
  view: FetchView<HistoryPage>;
  more: MoreStatus;
  excluded: ReadonlySet<string>;
};

type Options = {
  // 適用した条件。
  input: HistoryInput;
  // URLに戻りの印があるか(画面がURLの検索部から読む)。印があれば「戻った」、無ければ「開いた」。
  marked: boolean;
  // 端末で削除済みのラウンドのID(端末の一覧の`deleted`)。読み込みの前はnull。離れるときの記憶の除くIDに含める。
  deleted: ReadonlySet<string> | null;
  // 一覧のスクロールの入れ物。
  scrollRef: RefObject<HTMLElement | null>;
};

const NONE: ReadonlySet<string> = new Set();

const LOADING: Omit<Pages, "key"> = {
  view: { status: "loading" },
  more: { status: "idle" },
  excluded: NONE,
};

function moreStatusOf(result: FetchResult<unknown>): MoreStatus {
  return result.status === "ok" ? { status: "idle" } : result;
}

type Latest = Pick<Options, "input" | "deleted"> & {
  pages: Pages;
  // 「チーム」「ユーザー」の選択肢。取得の前と、取得の失敗の後はnull。
  people: People | null;
};

// 履歴のページの取得、連結、再試行、続きの自動の取得、戻ったときの表示の記憶を扱う。
// 先頭のページと「チーム」「ユーザー」の選択肢は、条件の変更、再試行、履歴の項目で開いたとき(URLに戻りの印が無いとき)に並行して取得し、一覧は選択肢を待たない。
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 状態と、取得・記憶・監視の各効果を1つの組にするフックで、内側の関数は個々に上限内である。
export function useHistoryPages(options: Options) {
  const { input, marked, deleted, scrollRef } = options;
  const history = useHistory();
  const [run, setRun] = useState(0);
  const [state, setState] = useState<Pages>({ key: "", ...LOADING });
  const [people, setPeople] = useState<People | null>(null);
  const [tail, setTail] = useState<HTMLElement | null>(null);

  const key = `${run}|${JSON.stringify(input)}`;
  // 取得の組が替わった直後の描画は、前の内容を見せず取得中にする。
  const pages: Pages = state.key === key ? state : { key, ...LOADING };
  const latest = useRef<Latest>({ input, pages, deleted, people });
  latest.current = { input, pages, deleted, people };
  // 古い取得の結果を捨てるための世代。取得の組が替わる・離れるたびに進める。
  const generation = useRef(0);
  const restorable = useRef(marked);
  const pendingScroll = useRef<number | null>(null);
  const opened = useRef(false);

  const retry = useCallback(() => setRun((n) => n + 1), []);

  // 履歴の項目で開いたとき(戻りの印が無いとき)は、表示済みを捨てて先頭から取得し、自分のURLに印を付ける。
  useEffect(() => {
    if (marked) {
      opened.current = true;
      return;
    }
    restorable.current = false;
    if (opened.current) setRun((n) => n + 1);
    opened.current = true;
    history.markReturn();
  }, [marked, history]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 取得するのは取得の組が替わったときだけで、最新の値はrefから読む
  useEffect(() => {
    generation.current += 1;
    const gen = generation.current;
    const snapshot = restorable.current ? history.recall() : null;
    restorable.current = false;
    if (snapshot) {
      // 戻ったときは取得せず、記憶の表示を使う。
      setPeople(snapshot.people);
      pendingScroll.current = snapshot.scrollTop;
      setState({
        key,
        view: { status: "ok", data: snapshot.page },
        more: { status: "idle" },
        excluded: snapshot.excluded,
      });
      return;
    }
    // 取得し直すときは、戻したときのスクロールの位置を使わない。
    pendingScroll.current = null;
    void history.loadPeople().then((result) => {
      if (generation.current !== gen) return;
      setPeople(result.status === "ok" ? result.data : null);
    });
    void history.loadPage(input, null).then((result) => {
      if (generation.current !== gen) return;
      setState({ key, ...LOADING, view: result });
    });
  }, [key]);

  // 先頭のページがオフラインの間は、通信の復帰で取り直す。
  const firstOffline = pages.view.status === "offline";
  useEffect(() => {
    if (!firstOffline) return;
    return history.whenOnline(retry);
  }, [firstOffline, retry, history]);

  // 続きの取得は、先頭のページが成功し、続きがあるときだけ始まる。
  const startMore = useCallback(() => {
    const { input: current, pages: at } = latest.current;
    const base = (at.view as { data: HistoryPage }).data;
    const gen = generation.current;
    // 次の描画の前に監視が続けて通知しても、2つ目の取得を始めないよう、最新の値にも取得中を写す。
    latest.current = {
      ...latest.current,
      pages: { ...at, more: { status: "loading" } },
    };
    setState((prev) =>
      prev.key === at.key ? { ...prev, more: { status: "loading" } } : prev,
    );
    void history.loadPage(current, base.after).then((result) => {
      if (generation.current !== gen) return;
      setState((prev) =>
        prev.key === at.key && prev.view.status === "ok"
          ? {
              ...prev,
              view:
                result.status === "ok"
                  ? {
                      status: "ok",
                      data: appendHistoryPage(prev.view.data, result.data),
                    }
                  : prev.view,
              more: moreStatusOf(result),
            }
          : prev,
      );
    });
  }, [history]);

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

  // 離れるとき、表示を記憶する。画面を外す直前に読む。
  useLayoutEffect(
    () => () => {
      generation.current += 1;
      rememberPages(history, latest.current, scrollRef.current?.scrollTop ?? 0);
    },
    [history, scrollRef],
  );

  return {
    view: pages.view,
    more: pages.more,
    excluded: pages.excluded,
    people,
    retry,
    retryMore: startMore,
    restoreScroll,
    tailRef: setTail,
  };
}

// 先頭のページが成功していれば、連結したページ、除くID(記憶の除くIDと、今の端末の削除済みの和)、選択肢(取得できていなければnull)、スクロールの位置を記憶し、成功していなければ記憶を消す。
function rememberPages(
  history: Pick<History, "remember">,
  { pages, deleted, people }: Latest,
  scrollTop: number,
): void {
  if (pages.view.status !== "ok") {
    history.remember(null);
    return;
  }
  history.remember({
    page: pages.view.data,
    excluded: new Set([...pages.excluded, ...(deleted ?? [])]),
    people,
    scrollTop,
  });
}
