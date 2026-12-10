import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";
import type { HistoryViewMemory } from "./history-view-memory";

// 書いた内容を観測できる、メモリ上の履歴の条件の記憶。
// read()は最後にwrite()した条件(書いていなければ初期の条件)を返す。
export function createFakeHistoryViewMemory(
  initial: HistoryInput = DEFAULT_HISTORY_INPUT,
) {
  let stored = initial;
  const memory: HistoryViewMemory = {
    read: () => stored,
    write: (input) => {
      stored = input;
    },
  };
  return { memory, stored: () => stored };
}
