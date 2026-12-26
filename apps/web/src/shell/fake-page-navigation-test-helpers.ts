import { vi } from "vitest";
import type { PageNavigation } from "./browser-page-navigation";

// 遷移の呼び出しを観測できる画面の遷移。
// go・replaceは`begin`してから真で解決する。移動の途中や移らなかった場合は、テストが戻り値を差し替える。
// 別の操作が起きたことは`begin()`で、今の画面の準備の結果が届いたことは`arrive()`で作る。
// here: 今の場所(既定は`/`)。
export function createFakePageNavigation(options: { here?: string } = {}) {
  let latest = 0;
  let waits = 0;
  let preparing = 0;
  let arrived: { key: string; value: unknown } | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const begin = vi.fn(() => {
    latest += 1;
    const own = latest;
    return () => own === latest;
  });
  const move = async (_path: string) => {
    begin();
    return true;
  };
  const go = vi.fn<(path: string) => Promise<boolean>>(move);
  const replace = vi.fn<(path: string) => Promise<boolean>>(move);
  const rewrite = vi.fn<(path: string) => void>();
  const load = vi.fn<(path: string) => void>();
  const loadReplacing = vi.fn<(path: string) => void>();
  const reload = vi.fn<() => void>();
  const leave = vi.fn(() => {
    begin();
    arrived = null;
    notify();
  });
  const here = vi.fn(() => options.here ?? "/");
  const waiting = () => waits > 0;
  const arrive = (key: string, value: unknown) => {
    arrived = { key, value };
    notify();
  };
  const pageNavigation: PageNavigation = {
    begin,
    go,
    replace,
    rewrite,
    arrival: <T>(key: string) =>
      arrived?.key === key ? (arrived.value as T) : null,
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
    waiting,
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => () => {},
    leave,
    load,
    loadReplacing,
    reload,
    here,
  };
  return {
    pageNavigation,
    begin,
    go,
    replace,
    rewrite,
    load,
    loadReplacing,
    reload,
    here,
    waiting,
    arrive,
    // 画面を描く前に、準備の結果を置く。手元の値はその場で、応答を待つ結果は届いた時に置く。次の準備を始めると、前の準備の結果は届いても置かない。
    prepare(preparation: { key: string; result: unknown } | null) {
      preparing += 1;
      const own = preparing;
      if (preparation === null) return;
      const { key, result } = preparation;
      if (result instanceof Promise)
        void result.then((value) => {
          if (own === preparing) arrive(key, value);
        });
      else arrive(key, result);
    },
  };
}
