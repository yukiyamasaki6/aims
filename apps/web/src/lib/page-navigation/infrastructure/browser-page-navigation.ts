import type { PageNavigation } from "../contract/page-navigation";

// ブラウザの履歴とページの読み込みによる遷移。
// goとreplaceはHistory APIでURLだけを変える。Next.jsは、渡した状態に自分の内部の印を写して取り込み、usePathnameとuseSearchParamsを新しいURLに合わせる(サーバーへは要求しない)。
export function createBrowserPageNavigation(): PageNavigation {
  return {
    go: (path) => window.history.pushState(null, "", path),
    replace: (path) => window.history.replaceState(null, "", path),
    load: (path) => window.location.assign(path),
  };
}
