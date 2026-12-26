"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// 取得の結果。種類は利用側が決め、この部品はok・offlineと、取得関数のrejectを写すerrorだけを扱う。
type Fetched = { status: string };
type Loading = { status: "loading" };
type Failed = { status: "error" };

const LOADING: Loading = { status: "loading" };
const ERROR: Failed = { status: "error" };

type FetchedView<V> = {
  view: V;
  // 失敗を表示したまま取り直している間、真。
  retrying: boolean;
  // 今の表示を保ったまま取り直す。今がokで新しい結果がokでなければ、今の表示を保つ。
  reload: () => void;
};

// 取得の結果と、表示を保つ取り直しを扱う。取り直しが重なったら、最後に始めたものの結果だけを採る。
// first: 画面を開くときの準備で得た結果。あれば最初の結果にし、最初の取得をしない。無ければ表示の開始時に取得し、最初の結果までloadingにする。
// whenOnlineは、今オンラインなら直ちに、オフラインなら次の復帰で1回だけ合図を呼び、返す関数で取り消す。再描画で参照が変わらないものを渡す(変わると再購読する)。
export function useFetchResult<R extends Fetched>(
  fetcher: () => Promise<R>,
  whenOnline: (listener: () => void) => () => void,
  first: R,
): FetchedView<R | Failed>;
export function useFetchResult<R extends Fetched>(
  fetcher: () => Promise<R>,
  whenOnline: (listener: () => void) => () => void,
  first?: R | null,
): FetchedView<R | Failed | Loading>;
export function useFetchResult<R extends Fetched>(
  fetcher: () => Promise<R>,
  whenOnline: (listener: () => void) => () => void,
  first: R | null = null,
): FetchedView<R | Failed | Loading> {
  const [view, setView] = useState<R | Failed | Loading>(first ?? LOADING);
  const [fetching, setFetching] = useState(first === null);
  const latestFetcher = useRef(fetcher);
  latestFetcher.current = fetcher;
  // 最後に始めた取得。取得ごとに新しい値にする。
  const latest = useRef({});

  const reload = useCallback(() => {
    const own = {};
    latest.current = own;
    setFetching(true);
    const settle = (result: R | Failed) => {
      if (latest.current !== own) return;
      setFetching(false);
      setView((shown) =>
        shown.status === "ok" && result.status !== "ok" ? shown : result,
      );
    };
    // 取得関数がrejectしても、loadingのまま固定されないようerrorにする。
    latestFetcher.current().then(settle, () => settle(ERROR));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 最初の結果が無いときに、表示の開始時に1回だけ取得する
  useEffect(() => {
    if (first === null) reload();
  }, []);

  // offlineを表示していて取り直していない間だけ、通信の復帰(onlineイベント)で自動再取得する。取り直しの間を除くので、取り直しがまたofflineなら、待ちを張り直す。
  // errorは原因がonlineで解消するとは限らず、navigator.onLineの状態からの再試行は
  // 通信できないまま10秒ごとに繰り返すため、契機はonlineイベントだけにする。
  const awaiting = view.status === "offline" && !fetching;
  useEffect(() => {
    if (!awaiting) return;
    // offlineに決まる前にonlineが届いていた場合は、次のonlineが来ないため、その時点でオンラインならすぐ再取得する(whenOnlineが直ちに呼ぶ)。
    // オンラインでの再取得はofflineを返さないため、繰り返さない。
    return whenOnline(reload);
  }, [awaiting, reload, whenOnline]);

  const failed = view.status === "offline" || view.status === "error";
  return { view, retrying: failed && fetching, reload };
}
