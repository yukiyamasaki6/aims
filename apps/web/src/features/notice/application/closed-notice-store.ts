import type { Notice, StoredClosed } from "../domain/notice";

// 閉じたお知らせの`publishedAt`を残す約束。一時は端末に、恒久はタブ・PWAの利用の間だけ残す。保存先が使えない環境は想定しない。
export type ClosedNoticeStore = {
  read(): StoredClosed;
  add(persistence: Notice["persistence"], publishedAt: string): void;
};
