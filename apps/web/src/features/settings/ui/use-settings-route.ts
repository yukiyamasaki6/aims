"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { SETTINGS_ACCOUNT_HASH } from "@/routes";
import {
  isSettingsItemView,
  type SettingsView,
  settingsDepthOf,
  settingsHashOf,
  settingsHistoryStateOf,
  settingsLocationOf,
} from "../domain/settings-location";

// 設定パネルの経路の操作。
// view: 開いている表示。閉じているときはnull。busy: 項目の処理中。処理中は、移る、戻る、閉じる操作を受け付けない(ブラウザの戻る・進むは受け付ける)。
// open: 分類「アカウント」で開く(履歴を1つ積む)。move: パネルの中で移る。項目の画面へは履歴を1つ積み、分類へは今の項目を置き換える。
// back: 項目の画面から分類「アカウント」へ戻る(履歴を1つ戻る)。close: 起点まで履歴を戻して閉じる。どの操作も、今と同じ表示へは移らない。
// onBusyChange: 項目が処理中かを知らせる。表示が変わると処理中を解く。
export type SettingsRoute = {
  view: SettingsView | null;
  busy: boolean;
  open(): void;
  move(view: SettingsView): void;
  back(): void;
  close(): void;
  onBusyChange(busy: boolean): void;
};

// 事前描画と水和では閉じている(枠は静的なため、開くのは水和の後)。
const SERVER_HASH = "";

// 文書の読み込みごとに作る識別子。再読み込みの後に、前の文書が積んだ項目の段数で戻りすぎないために、積んだ項目に記す。
let documentId: string | null = null;

function currentDocumentId(): string {
  documentId ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return documentId;
}

function urlWithHash(hash: string): string {
  return window.location.pathname + window.location.search + hash;
}

// 今のハッシュの購読。購読の間、popstateとhashchangeをonTraverseへ渡す。
// 1回の移動でpopstateとhashchangeの両方が届くが、ハッシュが同じ値なら描き直さない。
function createHashStore(onTraverse: () => void) {
  const listeners = new Set<() => void>();
  return {
    // 自分の書き込みと、ブラウザの移動を購読者へ知らせる。
    notify() {
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      if (listeners.size === 0) {
        window.addEventListener("popstate", onTraverse);
        window.addEventListener("hashchange", onTraverse);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        window.removeEventListener("popstate", onTraverse);
        window.removeEventListener("hashchange", onTraverse);
      };
    },
    getSnapshot: () => window.location.hash,
  };
}

// ハッシュと履歴の読み書き。
// pushState・replaceStateには自分の値だけを持つ新しいオブジェクトを渡す(Next.jsは今の状態の内部の印を写して取り込む)。
function createSettingsHistory() {
  const store = createHashStore(onTraverse);
  // 閉じるための戻り(history.go)が、起点に着くのを待っている間は真。
  let closing = false;

  // 起点でハッシュを外して閉じる。
  function removeHash() {
    window.history.replaceState({}, "", urlWithHash(""));
    store.notify();
  }

  // ブラウザの戻る・進む、アドレス欄でのハッシュの書き換え、閉じるための戻りの到着。
  function onTraverse() {
    if (closing) {
      closing = false;
      if (settingsLocationOf(window.location.hash).view !== null) {
        removeHash();
        return;
      }
    }
    store.notify();
  }

  // 今の段数に1を足した項目を積む。今と同じハッシュへは積まない。
  function push(hash: string) {
    if (closing || window.location.hash === hash) return;
    const id = currentDocumentId();
    const depth = settingsDepthOf(window.history.state, id) + 1;
    const state = settingsHistoryStateOf(depth, id);
    window.history.pushState(state, "", urlWithHash(hash));
    store.notify();
  }

  // 履歴を増やさずに、ハッシュを書き換える。今の項目の段数は保つ。
  function replace(hash: string) {
    const id = currentDocumentId();
    const depth = settingsDepthOf(window.history.state, id);
    const state = depth > 0 ? settingsHistoryStateOf(depth, id) : {};
    window.history.replaceState(state, "", urlWithHash(hash));
    store.notify();
  }

  return {
    subscribe: store.subscribe,
    getSnapshot: store.getSnapshot,
    normalize: replace,
    open: () => push(SETTINGS_ACCOUNT_HASH),
    // 項目の画面へ下りるときだけ積み、分類の切り替えは置き換える。
    move(view: SettingsView) {
      const hash = settingsHashOf(view);
      if (isSettingsItemView(view)) return push(hash);
      if (!closing && window.location.hash !== hash) replace(hash);
    },
    // 積んだ項目なら1つ戻って、下りる前の分類へ着く。この文書が積んでいない項目(読み込み時に開いた項目の画面)では、置き換えて分類「アカウント」へ移る。
    back() {
      if (closing) return;
      if (settingsDepthOf(window.history.state, currentDocumentId()) > 0) {
        window.history.back();
        return;
      }
      replace(SETTINGS_ACCOUNT_HASH);
    },
    // 今の段数だけ戻って起点へ着き、起点のハッシュが設定のハッシュなら外す(着いたときのpopstateで行う)。段数が0なら戻らずに外す。
    close() {
      if (closing) return;
      const depth = settingsDepthOf(window.history.state, currentDocumentId());
      if (depth === 0) return removeHash();
      closing = true;
      window.history.go(-depth);
    },
  };
}

// 処理中の値。表示が変わると解く。
function useBusy(view: SettingsView | null) {
  const [busy, setBusy] = useState(false);
  const [busyView, setBusyView] = useState(view);
  if (busyView !== view) {
    setBusyView(view);
    setBusy(false);
  }
  return { busy, setBusy };
}

// 設定パネルの開閉と表示を、URLのハッシュと履歴から決める。`(main)`のレイアウトが1つ呼ぶ。
export function useSettingsRoute(): SettingsRoute {
  const [history] = useState(createSettingsHistory);
  const hash = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot,
    () => SERVER_HASH,
  );
  const location = settingsLocationOf(hash);

  // `#settings`と存在しない分類・項目は、分類「アカウント」のハッシュへ書き換える。
  useEffect(() => {
    if (location.normalize) history.normalize(SETTINGS_ACCOUNT_HASH);
  }, [history, location.normalize]);

  const { busy, setBusy } = useBusy(location.view);
  // 処理中は、パネルの操作による移動を受け付けない(ここが唯一の検査)。
  const unlessBusy =
    <A extends unknown[]>(action: (...args: A) => void) =>
    (...args: A) => {
      if (!busy) action(...args);
    };

  return {
    view: location.view,
    busy,
    open: history.open,
    move: unlessBusy(history.move),
    back: unlessBusy(history.back),
    close: unlessBusy(history.close),
    onBusyChange: setBusy,
  };
}
