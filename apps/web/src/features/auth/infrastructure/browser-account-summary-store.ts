import type { AccountSummaryStore } from "../application/account-summary-store";
import type { IdentityReader } from "../application/identity-reader";
import type { AccountSummary } from "../domain/account-summary";

const STORAGE_KEY = "aims:account-summary";

// 端末に、アカウントの概要を記録する(`localStorage`)。
// アクセストークンが切れたオフラインでは、セッションから概要(メールアドレス、Googleの手段)を読めないため、サインインの通知で書いた記録から表示する。
// 読み出しは、記録の利用者が端末の識別情報の利用者と違うときと、記録が無いときにnullを返す。記録を書くのはこの実装の書き込みだけで、形は検査しない。
export function createBrowserAccountSummaryStore(
  identity: IdentityReader,
): AccountSummaryStore {
  // 記録の変更を受ける購読者。アプリの入口が1つだけ作る実装の、書き込みと消去で知らせる。
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    read: () => {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw === null) return null;
      const summary = JSON.parse(raw) as AccountSummary;
      return summary.userId === identity.read() ? summary : null;
    },
    write: (summary) => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(summary));
      notify();
    },
    clear: () => {
      window.localStorage.removeItem(STORAGE_KEY);
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
