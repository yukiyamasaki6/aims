import { vi } from "vitest";
import type { PageNavigation } from "./browser-page-navigation";

// 遷移の呼び出しを観測できる画面の遷移。
// here: 今の場所(既定は`/`)。
export function createFakePageNavigation(options: { here?: string } = {}) {
  const go = vi.fn<(path: string) => void>();
  const replace = vi.fn<(path: string) => void>();
  const load = vi.fn<(path: string) => void>();
  const loadReplacing = vi.fn<(path: string) => void>();
  const reload = vi.fn<() => void>();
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
