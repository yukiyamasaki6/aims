import type { Notice } from "../domain/notice";

// 運営からの告知を読む約束。告知が無いときと、読めないときはnull。例外: 投げない。
export type NoticeSource = {
  read(): Promise<Notice | null>;
};
