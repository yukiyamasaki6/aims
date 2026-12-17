// ブラウザに触れる処理(自動入力の値の読み出しと、メール作成画面を開く)をまとめた取っ手と、その実装。
// 読み出しは値か無し(`null`)だけを返し、文言を持たない。取っ手の操作は例外を投げない。

export type ContactEnvironment = {
  // アプリの版(ビルド時に埋め込んだ値)。無い、または空のときはnull。
  readAppVersion(): string | null;
  // 端末とブラウザの情報(`navigator.userAgent`)。空のときはnull。
  readUserAgent(): string | null;
  // アカウントID。無い、または空文字のときはnull。
  readAccountId(): string | null;
  // `mailto:`のURLへ今のページの`location`を移して、メール作成画面を開く。失敗しても何も返さない。
  openMail(url: string): void;
};

function nonEmpty(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === "" ? null : value;
}

// readAccountId: 端末の識別情報の読み出し(入口が渡す)。
export function createBrowserContact(
  readAccountId: () => string | null,
): ContactEnvironment {
  return {
    // `process.env.NEXT_PUBLIC_APP_VERSION`は、ビルドが文字列に置き換えるので、この名前のまま、読む時点で書く。
    readAppVersion: () => nonEmpty(process.env.NEXT_PUBLIC_APP_VERSION),
    readUserAgent: () => nonEmpty(navigator.userAgent),
    readAccountId: () => nonEmpty(readAccountId()),
    openMail: (url) => {
      try {
        window.location.href = url;
      } catch {
        // メール作成画面が開けなくても、例外を投げない(取っ手の契約)。
      }
    },
  };
}
