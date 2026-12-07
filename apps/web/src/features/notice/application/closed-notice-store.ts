import type { Notice, StoredClosed } from "../domain/notice";

// 閉じたお知らせの`publishedAt`を残す約束。一時は端末に、恒久はタブ・PWAの利用の間だけ残す。例外: 投げない(保存できないときは、読みは空、書きは何もしない)。
export type ClosedNoticeStore = {
  read(): StoredClosed;
  add(persistence: Notice["persistence"], publishedAt: string): void;
};
