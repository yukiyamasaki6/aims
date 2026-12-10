// 画面の遷移と今の場所。例外: 投げない。
// go・replaceは、ページを読み込み直さずに移る(go: 履歴を積む、replace: 今の履歴を置き換える)。
// load・loadReplacing・reloadは、ページ全体を読み込み、前の画面の状態とメモリ上の内容を捨てる(load: 履歴を積む、loadReplacing: 履歴を残さない、reload: 今の文書をハッシュを保って読み込み直す)。
// here: 今の場所(パス、クエリ、ハッシュ)。
export type PageNavigation = {
  go(path: string): void;
  replace(path: string): void;
  load(path: string): void;
  loadReplacing(path: string): void;
  reload(): void;
  here(): string;
};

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
