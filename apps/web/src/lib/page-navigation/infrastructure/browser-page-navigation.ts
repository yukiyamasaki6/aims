import type { PageNavigation } from "../contract/page-navigation";

// ブラウザの履歴とページの読み込みによる遷移。
// goとreplaceはHistory APIでURLだけを変える。状態には`null`を渡す。今の`history.state`を渡すと、Next.jsは自分の内部の印を見て取り込まない。`null`なら、Next.jsは内部の印を写して取り込み、usePathnameとuseSearchParamsを新しいURLに合わせる(サーバーへは要求しない)。
// 今の場所の読み込み直しにloadReplacingを使わない。ハッシュを含めて今と同じURLへの置き換えは、文書の中の移動として扱われ、読み込み直さないため。
export function createBrowserPageNavigation(): PageNavigation {
  return {
    go: (path) => window.history.pushState(null, "", path),
    replace: (path) => window.history.replaceState(null, "", path),
    load: (path) => window.location.assign(path),
    loadReplacing: (path) => window.location.replace(path),
    reload: () => window.location.reload(),
    here: () =>
      window.location.pathname + window.location.search + window.location.hash,
  };
}
