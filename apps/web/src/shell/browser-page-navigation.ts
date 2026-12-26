// 画面の遷移と今の場所、行き先の画面の準備。例外: 投げない。
// 画面を移す操作は後勝ちで、最後の操作だけが画面と履歴に反映される。

// 画面の本文を描く前に要る内容。key: 画面の種類とIDを合わせた文字列。
// result: 手元の値で済むなら値そのもの、通信などを待つならPromise。Promiseは拒否しない(失敗も結果として返す)。
export type Preparation = { key: string; result: unknown | Promise<unknown> };

export type PageNavigation = {
  // 画面を移す操作の始まり。待っているアプリ内の移動をやめる。返す関数は、自分がまだ最後の操作なら真。
  begin(): () => boolean;
  // ページを読み込み直さずに移る(go: 履歴を積む、replace: 今の履歴を置き換える)。
  // 準備を待たない画面へは、呼んだその場でURLを変える。待つ画面へは、準備の間は元の画面とURLを残し、最後の操作のままなら変える。
  // 移ったら真、移らないと決まったら偽で解決する。
  go(path: string): Promise<boolean>;
  replace(path: string): Promise<boolean>;
  // 表示中の画面が自分のURLを書き直す。操作ではないので、待ちをやめず、準備もしない。
  rewrite(path: string): void;
  // 今の画面のために準備した結果。まだ無いか、`key`が違えばnull。
  arrival<T>(key: string): T | null;
  // 着いた後の画面が、本文が確定していない間の待ちを届ける。返す関数で終える。
  wait(): () => void;
  // 移動の準備、今の画面の準備、`wait`で届いた待ちのどれかがあるか。
  waiting(): boolean;
  // `waiting`と`arrival`の変化を知らせる。
  watch(listener: () => void): () => void;
  // 今のURLの画面を準備し、ブラウザの戻る・進むを扱い始める。水和の後に入口が1回呼ぶ。やめる関数を返す。
  start(): () => void;
  // この持ち主を通らずに、アプリの画面の外(紹介画面など)へ出た。待ちをやめ、覚えた画面を捨てる。同じURLへ戻ったときに、準備し直す。
  leave(): void;
  // ページ全体を読み込み、前の画面の状態とメモリ上の内容を捨てる(load: 履歴を積む、loadReplacing: 履歴を残さない、reload: 今の文書をハッシュを保って読み込み直す)。
  load(path: string): void;
  loadReplacing(path: string): void;
  reload(): void;
  // 今の場所(パス、クエリ、ハッシュ)。
  here(): string;
};

// 今の画面。url: ハッシュを除く場所。arrival: 準備した結果(準備の要らない画面と、準備の間はnull)。
type Screen = {
  url: string;
  arrival: { key: string; value: unknown } | null;
  preparing: boolean;
};

// ハッシュは設定パネルの表示で、画面を替えない。
const screenUrl = () => window.location.pathname + window.location.search;

// ブラウザの履歴とページの読み込みによる遷移。
// goとreplaceはHistory APIでURLだけを変える。状態には`null`を渡す。今の`history.state`を渡すと、Next.jsは自分の内部の印を見て取り込まない。`null`なら、Next.jsは内部の印を写して取り込み、usePathnameとuseSearchParamsを新しいURLに合わせる(サーバーへは要求しない)。
// 今の場所の読み込み直しにloadReplacingを使わない。ハッシュを含めて今と同じURLへの置き換えは、文書の中の移動として扱われ、読み込み直さないため。
// prepare: 経路の画面の準備を始める。準備の要らない画面はnull。
export function createBrowserPageNavigation(
  prepare: (path: string) => Preparation | null,
): PageNavigation {
  // 最後の操作。操作ごとに新しい値にする。
  let latest = {};
  // 待っているアプリ内の移動をやめる関数。
  let abandon: (() => void) | null = null;
  let current: Screen | null = null;
  let waits = 0;
  const listeners = new Set<() => void>();

  function notify() {
    for (const listener of [...listeners]) listener();
  }

  // 知らせずに操作を始める。続けて次の待ちを始める移動で、待ちが途切れたと知らせないため。
  function take(): () => boolean {
    const operation = {};
    latest = operation;
    abandon?.();
    abandon = null;
    return () => latest === operation;
  }

  function move(
    path: string,
    write: "pushState" | "replaceState",
  ): Promise<boolean> {
    const isLast = take();
    const preparation = prepare(path);
    function show(value: unknown) {
      window.history[write](null, "", path);
      current = {
        url: screenUrl(),
        arrival: preparation && { key: preparation.key, value },
        preparing: false,
      };
      notify();
    }
    const result = preparation?.result;
    if (!(result instanceof Promise)) {
      show(result);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      abandon = () => resolve(false);
      notify();
      void result.then((value) => {
        if (!isLast()) return;
        abandon = null;
        show(value);
        resolve(true);
      });
    });
  }

  // URLが既に変わっている画面を、準備して今の画面にする。
  function open() {
    const preparation = prepare(screenUrl());
    const result = preparation?.result;
    const pending = result instanceof Promise;
    const screen: Screen = {
      url: screenUrl(),
      arrival:
        preparation && !pending
          ? { key: preparation.key, value: result }
          : null,
      preparing: pending,
    };
    current = screen;
    notify();
    if (!preparation || !pending) return;
    void result.then((value) => {
      if (current !== screen) return;
      screen.arrival = { key: preparation.key, value };
      screen.preparing = false;
      notify();
    });
  }

  // 戻る・進む。ハッシュだけの違い(設定パネルの開閉)では、画面が替わらないので準備し直さない。
  function onTraverse() {
    take();
    if (current?.url === screenUrl()) notify();
    else open();
  }

  return {
    begin() {
      const isLast = take();
      notify();
      return isLast;
    },
    go: (path) => move(path, "pushState"),
    replace: (path) => move(path, "replaceState"),
    rewrite(path) {
      window.history.replaceState(null, "", path);
      // 覚えている場所も直す。直さないと、次の`popstate`で画面が替わったと誤る。
      if (current) current.url = screenUrl();
    },
    arrival: <T>(key: string) =>
      current?.arrival?.key === key ? (current.arrival.value as T) : null,
    wait() {
      let ended = false;
      waits += 1;
      notify();
      return () => {
        if (ended) return;
        ended = true;
        waits -= 1;
        notify();
      };
    },
    waiting: () => abandon !== null || current?.preparing === true || waits > 0,
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      window.addEventListener("popstate", onTraverse);
      open();
      return () => window.removeEventListener("popstate", onTraverse);
    },
    leave() {
      take();
      current = null;
      notify();
    },
    load: (path) => window.location.assign(path),
    loadReplacing: (path) => window.location.replace(path),
    reload: () => window.location.reload(),
    here: () => screenUrl() + window.location.hash,
  };
}
