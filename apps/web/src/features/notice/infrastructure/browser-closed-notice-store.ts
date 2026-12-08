import type { ClosedNoticeStore } from "../application/closed-notice-store";
import type { Notice } from "../domain/notice";

const STORAGE_KEY = "aims:closed-notices";

// 一時は端末(`localStorage`)、恒久はタブ・PWAの利用の間(`sessionStorage`)に残す。掃除はしない。
// 保存の領域は、使うときに初めて触る(事前描画では触らない)。
function storageOf(persistence: Notice["persistence"]): Storage {
  return persistence === "temporary"
    ? window.localStorage
    : window.sessionStorage;
}

function readIds(persistence: Notice["persistence"]): string[] {
  return JSON.parse(storageOf(persistence).getItem(STORAGE_KEY) ?? "[]");
}

export function createBrowserClosedNoticeStore(): ClosedNoticeStore {
  return {
    read: () => ({
      temporary: new Set(readIds("temporary")),
      permanent: new Set(readIds("permanent")),
    }),
    add: (persistence, publishedAt) =>
      storageOf(persistence).setItem(
        STORAGE_KEY,
        JSON.stringify([...new Set([...readIds(persistence), publishedAt])]),
      ),
  };
}
