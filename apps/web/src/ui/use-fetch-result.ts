"use client";

import { useCallback, useEffect, useState } from "react";
import type { WhenOnline } from "@/action";

// 取得の結果。種類は利用側が決め、この部品はok・offlineと、取得関数のrejectを写すerrorだけを扱う。
type Fetched = { status: string };

const LOADING = { status: "loading" } as const;
const ERROR = { status: "error" } as const;

// 取得中の状態、再試行、表示を保つ読み直しを扱う。
// 取得するのは表示の開始時、再試行、読み直しのときで、fetcherは効果の依存に含めない。
// whenOnlineは、今オンラインなら直ちに、オフラインなら次の復帰で1回だけ合図を呼び、返す関数で取り消す。再描画で参照が変わらないものを渡す(変わると再購読する)。
// 最後に始めた取得の結果だけを採る。
export function useFetchResult<R extends Fetched>(
  fetcher: () => Promise<R>,
  whenOnline: WhenOnline,
): {
  view: R | typeof ERROR | typeof LOADING;
  // 取得中の表示に戻して取り直す。
  retry: () => void;
  // 表示を保ったまま取り直す。今の表示がokで新しい結果がokでなければ、今の表示を保つ。
  reload: () => void;
} {
  const [view, setView] = useState<R | typeof ERROR | typeof LOADING>(LOADING);
  // 取得の要求。要求ごとに新しい値にして効果を走らせ、前の取得の結果は後始末で捨てる。
  const [request, setRequest] = useState({ keep: false });

  // biome-ignore lint/correctness/useExhaustiveDependencies: fetcherは表示の開始時、再試行、読み直しのときだけ呼ぶ
  useEffect(() => {
    let current = true;
    const settle = (result: R | typeof ERROR) => {
      if (!current) return;
      setView((shown) =>
        request.keep && shown.status === "ok" && result.status !== "ok"
          ? shown
          : result,
      );
    };
    // 取得関数がrejectしても、loadingのまま固定されないようerrorにする。
    fetcher().then(settle, () => settle(ERROR));
    return () => {
      current = false;
    };
  }, [request]);

  const retry = useCallback(() => {
    setView(LOADING);
    setRequest({ keep: false });
  }, []);
  const reload = useCallback(() => setRequest({ keep: true }), []);

  // offline表示の間だけ、通信の復帰(onlineイベント)で自動再取得する。
  // errorは原因がonlineで解消するとは限らず、navigator.onLineの状態からの再試行は
  // 通信できないまま10秒ごとに繰り返すため、契機はonlineイベントだけにする。
  const offline = view.status === "offline";
  useEffect(() => {
    if (!offline) return;
    // offlineに決まる前にonlineが届いていた場合は、次のonlineが来ないため、その時点でオンラインならすぐ再取得する(whenOnlineが直ちに呼ぶ)。
    // オンラインでの再取得はofflineを返さないため、繰り返さない。
    return whenOnline(retry);
  }, [offline, retry, whenOnline]);
  return { view, retry, reload };
}
