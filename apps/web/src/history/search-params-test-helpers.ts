// `next/navigation`の`useSearchParams`の偽物。`vi.mock`の生成関数から読むため、画面を読み込まない。
import { useSyncExternalStore } from "react";

// URLの検索部を持ち、変わると購読する描画をやり直させる。
// jsdomでは、Next.jsが`history.replaceState`を取り込んで検索部を替える動きを再現できない。画面の移動の置き換え(`replace`)に応じて検索部を替えるだけの代用にする。
let search = "";
const listeners = new Set<() => void>();
const snapshot = () => search;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const fakeSearchParams = {
  useSearchParams: () => {
    const current = useSyncExternalStore(subscribe, snapshot, snapshot);
    return new URLSearchParams(current);
  },
  // 検索部を替え、購読者へ知らせる。
  set(next: string) {
    search = next;
    for (const listener of [...listeners]) listener();
  },
  reset() {
    search = "";
    listeners.clear();
  },
};
