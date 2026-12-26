import {
  type DeviceStorage,
  type ValueShapeHistory,
  versionedValueOf,
} from "@/storage";
import type { Notice, StoredClosed } from "./notice";

export const CLOSED_STORAGE_KEY = "aims:closed-notices";

// 閉じたお知らせの保存の形の版の規則の表。2つの置き場で同じ表を使う。版1は`publishedAt`の配列のJSONである。形を変えたら段を足し、描画の前に保存を直接読むスクリプト(`notice-mark.ts`)も直す。
const CLOSED_HISTORY: ValueShapeHistory<string[]> = {
  floor: 1,
  steps: [],
  readFirst(raw) {
    const ids: unknown = JSON.parse(raw);
    if (!Array.isArray(ids))
      throw new Error("閉じたお知らせの保存が配列でない");
    return ids;
  },
  writeFirst: (ids) => JSON.stringify(ids),
};

// 閉じたお知らせの`publishedAt`を残す。一時は端末(`localStorage`)、恒久はタブ・PWAの利用の間(`sessionStorage`)に、同じ名前で残す。掃除はしない。
// 保存の領域は、使うときに初めて触る(事前描画では触らない)。保存先が使えない環境は想定しない。読めない保存は、閉じたお知らせが無いものとして消す。
export type ClosedNoticeStore = {
  read(): StoredClosed;
  add(persistence: Notice["persistence"], publishedAt: string): void;
};

export function createClosedNoticeStore(
  storage: Pick<DeviceStorage, "local" | "session">,
): ClosedNoticeStore {
  const records = {
    temporary: versionedValueOf<string[]>(
      storage.local(CLOSED_STORAGE_KEY),
      CLOSED_HISTORY,
    ),
    permanent: versionedValueOf<string[]>(
      storage.session(CLOSED_STORAGE_KEY),
      CLOSED_HISTORY,
    ),
  } satisfies Record<Notice["persistence"], unknown>;
  const readIds = (persistence: Notice["persistence"]): string[] =>
    records[persistence].read() ?? [];
  return {
    read: () => ({
      temporary: new Set(readIds("temporary")),
      permanent: new Set(readIds("permanent")),
    }),
    add: (persistence, publishedAt) =>
      records[persistence].write([
        ...new Set([...readIds(persistence), publishedAt]),
      ]),
  };
}
