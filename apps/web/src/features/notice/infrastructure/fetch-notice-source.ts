import type { NoticeSource } from "../application/notice-source";
import { noticeOf } from "../domain/notice";

// 配信する告知の文書を、キャッシュを使わずに読む。
export function createFetchNoticeSource(url: string): NoticeSource {
  return {
    async read() {
      try {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) return null;
        return noticeOf(await response.json());
      } catch {
        return null;
      }
    },
  };
}
