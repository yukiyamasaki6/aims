import type { IdentityReader } from "@/features/auth";
import type { HistoryViewMemory } from "../application/history-view-memory";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";

const STORAGE_KEY = "aims:history-view";

// 保存値の形の版。条件の形を変えたら進め、前の形の保存値を既定に戻す。
const VERSION = 2;

type Stored = { version: number; userId: string; input: HistoryInput };

function readStored(): Partial<Stored> | null {
  const raw = window.sessionStorage.getItem(STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

// タブごとの保存先(`sessionStorage`)に、形の版と利用者のIDを添えて記憶する。
// 保存値が無いとき、形の版か利用者が違うときは既定を返す。
export function createBrowserHistoryViewMemory(
  identityReader: IdentityReader,
): HistoryViewMemory {
  return {
    read() {
      const userId = identityReader.read();
      const stored = readStored();
      return userId !== null &&
        stored?.version === VERSION &&
        stored.userId === userId &&
        stored.input !== undefined
        ? stored.input
        : DEFAULT_HISTORY_INPUT;
    },
    write(input) {
      const userId = identityReader.read();
      if (userId === null) return;
      const stored: Stored = { version: VERSION, userId, input };
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    },
  };
}

// このタブの記憶が指定した利用者のものなら消す。アカウント削除で、端末の記録を消すために使う。別の利用者のものと、記憶が無いときは何もしない。
export function eraseHistoryViewMemory(userId: string): void {
  if (readStored()?.userId === userId) {
    window.sessionStorage.removeItem(STORAGE_KEY);
  }
}
