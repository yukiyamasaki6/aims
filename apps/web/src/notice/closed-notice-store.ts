import type { DeviceStorage, StorageHandle } from "@/storage";
import type { Notice, StoredClosed } from "./notice";

const STORAGE_KEY = "aims:closed-notices";

// 閉じたお知らせの`publishedAt`を残す。一時は端末(`localStorage`)、恒久はタブ・PWAの利用の間(`sessionStorage`)に、同じ名前で残す。掃除はしない。
// 保存の領域は、使うときに初めて触る(事前描画では触らない)。保存先が使えない環境は想定しない。
export type ClosedNoticeStore = {
  read(): StoredClosed;
  add(persistence: Notice["persistence"], publishedAt: string): void;
};

export function createClosedNoticeStore(
  storage: Pick<DeviceStorage, "local" | "session">,
): ClosedNoticeStore {
  const handles: Record<Notice["persistence"], StorageHandle> = {
    temporary: storage.local(STORAGE_KEY),
    permanent: storage.session(STORAGE_KEY),
  };
  const readIds = (persistence: Notice["persistence"]): string[] =>
    JSON.parse(handles[persistence].read() ?? "[]");
  return {
    read: () => ({
      temporary: new Set(readIds("temporary")),
      permanent: new Set(readIds("permanent")),
    }),
    add: (persistence, publishedAt) =>
      handles[persistence].write(
        JSON.stringify([...new Set([...readIds(persistence), publishedAt])]),
      ),
  };
}
