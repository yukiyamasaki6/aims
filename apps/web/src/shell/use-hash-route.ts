"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

// ハッシュで開くパネル(全体の設定パネル、チーム設定)の経路の操作。
// view: 開いている表示。閉じているときはnull。
// open: 根の表示で開く(履歴を1つ積む)。move: パネルの中で移る。項目の画面へは履歴を1つ積み、ほかの表示へは今の項目を置き換える。
// back: 項目の画面からその戻り先へ戻る(履歴を1つ戻る)。
// close: 起点まで履歴を戻して閉じる。自分のハッシュが外れて起点に居る状態になってから解決する。今のハッシュが自分のものでなければ、何もしない。
// open・move・backは、今と同じ表示へは移らない。
// 項目の処理中も、どの操作も受け付ける。表示が変わると項目の画面は外れ、実行中の処理の結果は画面に示さない(処理は止めない)。
export type HashRoute<View> = {
  view: View | null;
  open(): void;
  move(view: View): void;
  back(): void;
  close(): Promise<void>;
};

// ハッシュが表すパネルの表示。
// view: 開く表示。閉じているとき(自分のハッシュでないとき)はnull。
// normalize: ハッシュを根の表示のハッシュへ書き換える要否。
type HashLocation<View> = {
  view: View | null;
  normalize: boolean;
};

// パネルごとの規則。描画ごとに変わらない定数で渡す。
// depthKey: 履歴の項目の状態に、起点からの段数を持たせるキー。パネルごとに分け、ほかのパネルが積んだ項目を数えない。
export type HashRouteRules<View> = {
  locationOf(hash: string): HashLocation<View>;
  hashOf(view: View): string;
  isItem(view: View): boolean;
  rootView: View;
  // 項目の画面の戻り先。積んだ項目が無いときの`back`の置き換え先。
  parentView: View;
  depthKey: string;
};

// 事前描画と水和では閉じている(枠は静的なため、開くのは水和の後)。
const SERVER_HASH = "";

function urlWithHash(hash: string): string {
  return window.location.pathname + window.location.search + hash;
}

// 今のハッシュの購読。購読の間、popstateとhashchangeをonTraverseへ渡す。購読者は、このフックの1つだけである。
// 1回の移動でpopstateとhashchangeの両方が届くが、ハッシュが同じ値なら描き直さない。
function createHashStore(onTraverse: () => void) {
  let listener: (() => void) | undefined;
  return {
    // 自分の書き込みと、ブラウザの移動を購読者へ知らせる。
    notify: () => listener?.(),
    subscribe(next: () => void) {
      listener = next;
      window.addEventListener("popstate", onTraverse);
      window.addEventListener("hashchange", onTraverse);
      return () => {
        window.removeEventListener("popstate", onTraverse);
        window.removeEventListener("hashchange", onTraverse);
      };
    },
    getSnapshot: () => window.location.hash,
  };
}

// ハッシュと履歴の読み書き。
// pushState・replaceStateには自分の値だけを持つ新しいオブジェクトを渡す(Next.jsは今の状態の内部の印を写して取り込む)。
function createHashHistory<View>({
  locationOf,
  hashOf,
  isItem,
  rootView,
  parentView,
  depthKey,
}: HashRouteRules<View>) {
  const store = createHashStore(onTraverse);
  const rootHash = hashOf(rootView);
  // 閉じるための戻り(history.go)が起点に着くのを待っている間の、閉じ終わり。
  let closing: { done: Promise<void>; finish: () => void } | null = null;

  // 履歴の項目の起点からの段数。パネルが積んでいない項目(アドレス欄や読み込みで開いた項目)は0。
  function currentDepth(): number {
    const state: unknown = window.history.state;
    if (typeof state !== "object" || state === null) return 0;
    const depth = (state as Record<string, unknown>)[depthKey];
    return typeof depth === "number" ? depth : 0;
  }

  // 起点でハッシュを外して閉じる。
  function removeHash() {
    window.history.replaceState({}, "", urlWithHash(""));
    store.notify();
  }

  // ブラウザの戻る・進む、アドレス欄でのハッシュの書き換え、閉じるための戻りの到着。
  function onTraverse() {
    if (!closing) return store.notify();
    const { finish } = closing;
    closing = null;
    if (locationOf(window.location.hash).view !== null) removeHash();
    else store.notify();
    finish();
  }

  // 今の段数に1を足した項目を積む。今と同じハッシュへは積まない。
  function push(hash: string) {
    if (closing || window.location.hash === hash) return;
    const state = { [depthKey]: currentDepth() + 1 };
    window.history.pushState(state, "", urlWithHash(hash));
    store.notify();
  }

  // 履歴を増やさずに、ハッシュを書き換える。今の項目の段数は保つ。
  function replace(hash: string) {
    const depth = currentDepth();
    const state = depth > 0 ? { [depthKey]: depth } : {};
    window.history.replaceState(state, "", urlWithHash(hash));
    store.notify();
  }

  return {
    subscribe: store.subscribe,
    getSnapshot: store.getSnapshot,
    normalize: () => replace(rootHash),
    open: () => push(rootHash),
    // 項目の画面へ下りるときだけ積み、ほかの表示への切り替えは置き換える。
    move(view: View) {
      const hash = hashOf(view);
      if (isItem(view)) return push(hash);
      if (!closing && window.location.hash !== hash) replace(hash);
    },
    // 積んだ項目なら1つ戻って、下りる前の表示へ着く。パネルが積んでいない項目(アドレス欄や読み込みで開いた項目の画面)では、置き換えて戻り先へ移る。
    back() {
      if (closing) return;
      if (currentDepth() > 0) {
        window.history.back();
        return;
      }
      replace(hashOf(parentView));
    },
    // 今の段数だけ戻って起点へ着き、起点のハッシュが自分のものなら外す(着いたときのpopstateで行う)。段数が0なら戻らずに外す。
    close(): Promise<void> {
      if (closing) return closing.done;
      if (locationOf(window.location.hash).view === null)
        return Promise.resolve();
      const depth = currentDepth();
      if (depth === 0) {
        removeHash();
        return Promise.resolve();
      }
      let finish = () => {};
      const done = new Promise<void>((resolve) => {
        finish = resolve;
      });
      closing = { done, finish };
      window.history.go(-depth);
      return done;
    },
  };
}

// パネルの開閉と表示を、URLのハッシュと履歴から決める。
export function useHashRoute<View>(
  rules: HashRouteRules<View>,
): HashRoute<View> {
  const [history] = useState(() => createHashHistory(rules));
  const hash = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot,
    () => SERVER_HASH,
  );
  const location = rules.locationOf(hash);

  // 接頭だけのハッシュと、存在しない表示を指すハッシュは、根の表示のハッシュへ書き換える。
  useEffect(() => {
    if (location.normalize) history.normalize();
  }, [history, location.normalize]);

  return {
    view: location.view,
    open: history.open,
    move: history.move,
    back: history.back,
    close: history.close,
  };
}
