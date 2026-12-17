import type { ContactEnvironment } from "./index";

// 偽の取っ手。読み出しの返す値(値か`null`)を設定でき、「開く」に渡されたURLを記録する。「開く」は例外を投げない(取っ手の契約)。
export function createFakeContact(
  values: {
    version?: string | null;
    userAgent?: string | null;
    accountId?: string | null;
  } = {},
): ContactEnvironment & { opened: string[] } {
  const opened: string[] = [];
  return {
    opened,
    readAppVersion: () => values.version ?? null,
    readUserAgent: () => values.userAgent ?? null,
    readAccountId: () => values.accountId ?? null,
    openMail: (url: string) => {
      opened.push(url);
    },
  };
}

export const SUPPORT_EMAIL = "support@aims-archery.com";

// `mailto:`のURLを、宛先・件名・本文(改行は`\n`に直す)に分ける。
export function decodeMailto(url: string): {
  to: string;
  subject: string;
  body: string;
} {
  const match = /^mailto:([^?]*)\?([\s\S]*)$/.exec(url);
  if (match === null) throw new Error(`mailtoのURLでない: ${url}`);
  const fields = Object.fromEntries(
    match[2].split("&").map((pair) => {
      const [key, ...value] = pair.split("=");
      return [key, decodeURIComponent(value.join("="))];
    }),
  );
  return {
    to: decodeURIComponent(match[1]),
    subject: fields.subject,
    body: fields.body.replace(/\r\n/g, "\n"),
  };
}

// 設計「本文の定型」の不具合の本文(区切り線の下に自動で入る3行を持つ)。
export function bugBodyOf(info: {
  version: string;
  userAgent: string;
  accountId: string;
}): string {
  return [
    "【どのような不具合がありましたか？】",
    "",
    "",
    "【どの画面で、どのような操作をしたときに起きましたか？】",
    "",
    "",
    "――――――――――",
    "以下の情報があると、不具合の確認や対応がしやすくなります。",
    "共有したくない情報があれば、削除してから送信してください。",
    "",
    `アプリのバージョン: ${info.version}`,
    `端末・ブラウザ: ${info.userAgent}`,
    `アカウントID: ${info.accountId}`,
  ].join("\n");
}

// 設計「本文の定型」の要望の本文。
export const FEATURE_REQUEST_BODY = [
  "【使っていて不便に感じることや、気になる点はありますか？】",
  "",
  "",
  "【改善してほしい点や、追加してほしい機能はありますか？】",
  "",
  "",
].join("\n");
