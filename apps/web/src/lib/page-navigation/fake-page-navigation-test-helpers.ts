import { vi } from "vitest";
import type { PageNavigation } from "./contract/page-navigation";

// 遷移の呼び出しを観測できる画面の遷移。
// here: 今の場所(既定は`/`)。
// log: 渡すと`go:<path>`、`replace:<path>`、`load:<path>`、`loadReplacing:<path>`、`reload`を追記する(保存との順序の検証に使う)。
// onGo: goのときに挙動を足す。
export function createFakePageNavigation(
  options: {
    here?: string;
    log?: string[];
    onGo?: (path: string) => void;
  } = {},
) {
  const record = (entry: string): void => {
    options.log?.push(entry);
  };
  const go = vi.fn((path: string) => {
    record(`go:${path}`);
    options.onGo?.(path);
  });
  const replace = vi.fn((path: string) => record(`replace:${path}`));
  const load = vi.fn((path: string) => record(`load:${path}`));
  const loadReplacing = vi.fn((path: string) =>
    record(`loadReplacing:${path}`),
  );
  const reload = vi.fn(() => record("reload"));
  const here = vi.fn(() => options.here ?? "/");
  const pageNavigation: PageNavigation = {
    go,
    replace,
    load,
    loadReplacing,
    reload,
    here,
  };
  return { pageNavigation, go, replace, load, loadReplacing, reload, here };
}
