// 招待リンクの受け渡しに使うブラウザの機能。例外は投げず、結果で返す。

export type BrowserInvitation = {
  // 今のサイトの、経路の絶対URL。
  urlOf(path: string): string;
  // 端末の共有の機能があるか。
  canShare(): boolean;
  // 端末の共有を、共有文とURLで開く。利用者がやめた場合も、失敗した場合も、何もしない。
  share(content: { text: string; url: string }): Promise<void>;
  // 写せたら真。
  copy(text: string): Promise<boolean>;
};

export function createBrowserInvitation(): BrowserInvitation {
  return {
    urlOf: (path) => new URL(path, window.location.origin).href,
    canShare: () => typeof navigator.share === "function",
    async share({ text, url }) {
      try {
        await navigator.share({ text, url });
      } catch {}
    },
    async copy(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
  };
}
