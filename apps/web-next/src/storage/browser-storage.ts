// 端末の小さな保存(localStorage・sessionStorage)の取っ手と、退会で消す対象の実行。保存のグローバルに触れるのは、この単位だけである。
// 保存の領域は、取っ手を使うときに初めて触る(生成と事前描画では触らない)。
// 保存先が使えない環境と満杯の環境は、旧い各実装と同じく想定しない(取っ手の読み書きは、そのとき投げる)。退会の消去だけは、投げずに行ごとの失敗として返す。
import {
  type IndexedDbName,
  type LocalName,
  type SessionName,
  STORAGE_REGISTRY,
  type StorageRow,
} from "./registry";

// 小さな値の取っ手。値は文字列で、形(JSONの読み書きと照合)は持ち主が決める。
export type StorageHandle = {
  // 無ければnull。
  read(): string | null;
  write(value: string): void;
  remove(): void;
};

// 行ごとの消去の結果。退会で消す行の全てについて返す。
export type EraseResult = { key: string; erased: boolean };

export type DeviceStorage = {
  local(name: LocalName): StorageHandle;
  session(name: SessionName): StorageHandle;
  // IndexedDBの行を消す関数を、持ち主が登録する。同じ名前に登録し直すと、後の関数に替わる。
  onEraseUser(
    name: IndexedDbName,
    erase: (userId: string) => Promise<void> | void,
  ): void;
  // 退会で消す行の全てを試みる。1つの行の失敗で、ほかの行を止めない。全ての行を試み終えると解決し、拒否しない。
  // 関数が登録されていない行は、失敗した行として返す。
  eraseUser(userId: string): Promise<EraseResult[]>;
  // 退会で消す行のうち、消去の関数が登録されていないものの名前。入口の結線のテストが、結線の後に空であることを確かめる。
  unregistered(): string[];
};

type WebArea = "localStorage" | "sessionStorage";

function handleOf(area: WebArea, name: string): StorageHandle {
  return {
    read: () => window[area].getItem(name),
    write: (value) => window[area].setItem(name, value),
    remove: () => window[area].removeItem(name),
  };
}

export function createStorage(): DeviceStorage {
  const erasers = new Map<string, (userId: string) => Promise<void> | void>();
  const rows: readonly StorageRow[] = STORAGE_REGISTRY;
  const erasable = rows.filter((row) => row.onEraseUser === "erase");

  async function eraseRow(row: StorageRow, userId: string): Promise<void> {
    if ("namesOf" in row) {
      for (const name of row.namesOf(userId)) {
        for (const place of row.places as readonly WebArea[]) {
          handleOf(place, name).remove();
        }
      }
      return;
    }
    const erase = erasers.get(row.key);
    if (!erase) throw new Error(`消去の関数が登録されていない: ${row.key}`);
    await erase(userId);
  }

  return {
    local: (name) => handleOf("localStorage", name),
    session: (name) => handleOf("sessionStorage", name),
    onEraseUser(name, erase) {
      erasers.set(name, erase);
    },
    async eraseUser(userId) {
      const settled = await Promise.allSettled(
        erasable.map((row) => eraseRow(row, userId)),
      );
      return erasable.map((row, index) => ({
        key: row.key,
        erased: settled[index].status === "fulfilled",
      }));
    },
    unregistered: () =>
      erasable
        .filter((row) => !("namesOf" in row) && !erasers.has(row.key))
        .map((row) => row.key),
  };
}
