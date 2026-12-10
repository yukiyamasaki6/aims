import type { HistoryInput } from "../domain/history-view-state";

// 履歴に適用した条件を、タブごとに記憶する約束。別の利用者の記憶は引き継がない。
export type HistoryViewMemory = {
  // 記憶した条件。記憶が無い、別の利用者のもの、形の版が違うときは既定。
  read(): HistoryInput;
  write(input: HistoryInput): void;
};
