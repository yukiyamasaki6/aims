// メール作成画面を開くためのURL(`mailto:`)を作る純粋な関数。文言は持たず、受け取った文言を使う。

// 公式メールのアドレス。
export const CONTACT_EMAIL = "support@aims-archery.com";

// 連絡先の種別。
export type ContactKind = "bug" | "request";

// 不具合の本文の自動入力の欄の文言。
type BugMailTexts = {
  subject: string;
  whatHeading: string;
  whereHeading: string;
  infoDivider: string;
  infoNotice: string;
  versionLabel: string;
  userAgentLabel: string;
  accountIdLabel: string;
  unknown: string;
  none: string;
};

// 要望の文言。
type RequestMailTexts = {
  subject: string;
  inconvenienceHeading: string;
  improvementHeading: string;
};

// 不具合の自動入力の値。無し(`null`)と空文字は、版とuserAgentでは「不明」、アカウントIDでは「なし」にする。
type BugMailInfo = {
  version: string | null;
  userAgent: string | null;
  accountId: string | null;
};

export type ContactMailRequest =
  | { kind: "bug"; to: string; texts: BugMailTexts; info: BugMailInfo }
  | { kind: "request"; to: string; texts: RequestMailTexts };

// 見出しの下に空行を置き、利用者が記入する欄にする。
function section(heading: string): string {
  return `${heading}\n\n`;
}

function bugBody(texts: BugMailTexts, info: BugMailInfo): string {
  const orElse = (value: string | null, fallback: string) =>
    value === null || value === "" ? fallback : value;
  return [
    section(texts.whatHeading),
    section(texts.whereHeading),
    `${texts.infoDivider}\n${texts.infoNotice}\n`,
    `${texts.versionLabel}: ${orElse(info.version, texts.unknown)}\n${texts.userAgentLabel}: ${orElse(info.userAgent, texts.unknown)}\n${texts.accountIdLabel}: ${orElse(info.accountId, texts.none)}`,
  ].join("\n");
}

function requestBody(texts: RequestMailTexts): string {
  return [
    section(texts.inconvenienceHeading),
    section(texts.improvementHeading),
  ].join("\n");
}

// 件名と本文を符号化し、改行を`%0D%0A`で表した`mailto:`のURL。
export function contactMailUrl(request: ContactMailRequest): string {
  const body =
    request.kind === "bug"
      ? bugBody(request.texts, request.info)
      : requestBody(request.texts);
  const encode = (text: string) =>
    encodeURIComponent(text).replace(/%0A/g, "%0D%0A");
  return `mailto:${request.to}?subject=${encode(request.texts.subject)}&body=${encode(body)}`;
}
