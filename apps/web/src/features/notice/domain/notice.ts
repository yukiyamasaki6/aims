// 運営からの告知。`publishedAt`は出した日時(エポックからのミリ秒)。
export type Notice = { body: string; publishedAt: number };

function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
}

// 配信する告知の文書(`{"notice": {"body": 本文, "publishedAt": 日時の文字列}}`)の形を確かめ、表示する告知に変える。
// 告知が無い(`{"notice": null}`)か、形が違えばnull。
export function noticeOf(content: unknown): Notice | null {
  const notice = fieldOf(content, "notice");
  const body = fieldOf(notice, "body");
  const publishedAt = fieldOf(notice, "publishedAt");
  if (typeof body !== "string" || body.trim() === "") return null;
  if (typeof publishedAt !== "string") return null;
  const time = Date.parse(publishedAt);
  return Number.isNaN(time) ? null : { body, publishedAt: time };
}
