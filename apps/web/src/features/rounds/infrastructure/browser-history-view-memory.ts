import type { IdentityReader } from "@/features/auth";
import type { HistoryViewMemory } from "../application/history-view-memory";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";

const STORAGE_KEY = "aims:history-view";

// 保存値の形の版。条件の形を変えたら進め、前の形の保存値を既定に戻す。
const VERSION = 2;

// 利用者のIDは、書いた時点の端末の識別情報(この画面はサインイン中にだけ出る)。
type Stored = { version: number; userId: string | null; input: HistoryInput };

// タブごとの保存先(`sessionStorage`)に、形の版と利用者のIDを添えて記憶する。
// 保存値が無いとき、形の版か利用者が違うときは既定を返す。保存値を書くのはこの実装だけで、形は検査しない。
export function createBrowserHistoryViewMemory(
  identityReader: IdentityReader,
): HistoryViewMemory {
  return {
    read() {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      const stored: Stored | null = raw === null ? null : JSON.parse(raw);
      return stored?.version === VERSION &&
        stored.userId === identityReader.read()
        ? stored.input
        : DEFAULT_HISTORY_INPUT;
    },
    write(input) {
      const stored: Stored = {
        version: VERSION,
        userId: identityReader.read(),
        input,
      };
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    },
  };
}
