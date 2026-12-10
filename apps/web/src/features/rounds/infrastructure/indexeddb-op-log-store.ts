import {
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
} from "idb";
import type {
  OpLogEntry,
  OpLogStore,
  RoundStoreGroup,
} from "../application/op-log-store";
import type { RoundBaseRecord } from "../domain/round-base";
import { keepsRoundBase } from "../domain/round-retention";

const DB_NAME = "aims-sync";
// 保存の形を変えたら上げる。更新では、以前の内容を移行せずに全てのstoreを作り直す。
const DB_VERSION = 10;
const STORE_NAME = "ops";
const BASE_STORE_NAME = "bases";

// `bases`の行。
type StoredBase = {
  base: RoundBaseRecord;
  userId: string;
  roundId: string;
};

interface OpLogDb extends DBSchema {
  ops: {
    key: number;
    value: OpLogEntry;
    indexes: { "by-event-id": string; "by-round": string };
  };
  bases: {
    key: [string, string];
    value: StoredBase;
  };
}

type OpLogTx<Mode extends IDBTransactionMode> = IDBPTransaction<
  OpLogDb,
  ["ops", "bases"],
  Mode
>;

// 端末の操作の列の保存。別のタブ(新しい版)が保存の形を上げようとすると、接続を閉じて`onVersionChange`の購読者へ知らせる。
export type IndexedDbOpLogStore = OpLogStore & {
  // 接続を閉じたことの通知。以後の読み書きは失敗する。購読者は1つで、文書の間、解除しない。
  onVersionChange(listener: () => void): void;
};

// versionの更新が古い版の接続で塞がれているとき、開く処理は塞ぎが解けるまで終わらない。古い版は、塞いだと知るとすぐ接続を閉じる。
async function openOpLogDb(
  onClosed: () => void,
): Promise<IDBPDatabase<OpLogDb>> {
  const db = await openDB<OpLogDb>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      for (const name of Array.from(database.objectStoreNames)) {
        database.deleteObjectStore(name);
      }
      const store = database.createObjectStore(STORE_NAME, {
        keyPath: "seq",
        autoIncrement: true,
      });
      store.createIndex("by-event-id", "eventId", { unique: true });
      store.createIndex("by-round", "roundId");
      database.createObjectStore(BASE_STORE_NAME, {
        keyPath: ["userId", "roundId"],
      });
    },
    blocking() {
      db.close();
      onClosed();
    },
  });
  return db;
}

// 1つのトランザクションで、書き込みの途中で失敗したときは全て取り消す。
async function inTransaction<T>(
  database: Promise<IDBPDatabase<OpLogDb>>,
  run: (tx: OpLogTx<"readwrite">) => Promise<T>,
): Promise<T> {
  const db = await database;
  const tx = db.transaction([STORE_NAME, BASE_STORE_NAME], "readwrite");
  try {
    const result = await run(tx);
    await tx.done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // 完了済みのトランザクションは取り消せない。
    }
    await tx.done.catch(() => {});
    throw error;
  }
}

// IndexedDBは、範囲の重なる読み書きのトランザクションを作った順に実行する。作る順は呼んだ順(同じ接続を待つ順)のため、追記は呼んだ順に採番される。
export function createIndexedDbOpLogStore(): IndexedDbOpLogStore {
  let opened: Promise<IDBPDatabase<OpLogDb>> | undefined;
  let onVersionChange = () => {};
  const database = () => {
    opened ??= openOpLogDb(() => onVersionChange());
    return opened;
  };
  const write = <T>(run: (tx: OpLogTx<"readwrite">) => Promise<T>) =>
    inTransaction(database(), run);

  return {
    onVersionChange(listener) {
      onVersionChange = listener;
    },
    append(entry, base) {
      return write(async (tx) => {
        // `seq`はautoIncrementが保存時に付けるため、保存する値の型に合わせて断言する。
        const seq = await tx.objectStore(STORE_NAME).add(entry as OpLogEntry);
        if (base && entry.userId !== null) {
          await putAppendedBase(tx, entry.roundId, entry.userId, base);
        }
        return seq;
      });
    },
    async loadAll(userId) {
      const db = await database();
      const tx = db.transaction([STORE_NAME, BASE_STORE_NAME], "readonly");
      const [all, bases] = await Promise.all([
        tx.objectStore(STORE_NAME).getAll(),
        tx.objectStore(BASE_STORE_NAME).getAll(),
      ]);
      await tx.done;
      return groupByRound(all, bases, userId);
    },
    commit(roundId, userId, base, covered) {
      return write((tx) => commitBase(tx, { roundId, userId, base, covered }));
    },
    ack(eventId, appliedFields) {
      return write(async (tx) => {
        const ops = tx.objectStore(STORE_NAME);
        const entry = await ops.index("by-event-id").get(eventId);
        if (!entry) return;
        await ops.put({ ...entry, confirmedFields: appliedFields });
      });
    },
    async retire(eventIds) {
      const db = await database();
      const tx = db.transaction(STORE_NAME, "readwrite");
      for (const eventId of eventIds) {
        const key = await tx.store.index("by-event-id").getKey(eventId);
        if (key !== undefined) await tx.store.delete(key);
      }
      await tx.done;
    },
    erase(userId) {
      return write(async (tx) => {
        const ops = tx.objectStore(STORE_NAME);
        for (const entry of await ops.getAll()) {
          if (entry.userId === userId) await ops.delete(entry.seq);
        }
        const bases = tx.objectStore(BASE_STORE_NAME);
        for (const key of await bases.getAllKeys()) {
          if (key[0] === userId) await bases.delete(key);
        }
      });
    },
  };
}

// 追記とともに渡されたベースを、ラウンドのベースが保存に無いときだけ保存する。
async function putAppendedBase(
  tx: OpLogTx<"readwrite">,
  roundId: string,
  userId: string,
  base: RoundBaseRecord,
) {
  const bases = tx.objectStore(BASE_STORE_NAME);
  if ((await bases.get([userId, roundId])) !== undefined) return;
  await bases.put({ userId, roundId, base });
}

// 取得したベースを列へ反映する。控えた操作を消し、ベースを置き換える。
async function commitBase(
  tx: OpLogTx<"readwrite">,
  fetched: {
    roundId: string;
    userId: string;
    base: RoundBaseRecord | null;
    covered: readonly string[];
  },
) {
  const { roundId, userId, base, covered } = fetched;
  const bases = tx.objectStore(BASE_STORE_NAME);
  const ops = tx.objectStore(STORE_NAME);
  const remaining: OpLogEntry[] = [];
  for (const entry of await roundEntries(tx, roundId, userId)) {
    if (covered.includes(entry.eventId)) await ops.delete(entry.seq);
    else remaining.push(entry);
  }
  // サーバーに無い(null)か、保持の規則に当たらないときは、ベースの行を消す。規則は操作が残れば当たるため、消すときは残る操作が無い。
  if (base === null || !keepsRoundBase(base, remaining)) {
    await bases.delete([userId, roundId]);
    return;
  }
  await bases.put({ userId, roundId, base });
}

// 現在のユーザーの、ラウンドの操作。`by-round`の索引は同じラウンドの中で主キー`seq`の昇順に返すため、並べ直さない。
async function roundEntries(
  tx: OpLogTx<IDBTransactionMode>,
  roundId: string,
  userId: string,
): Promise<OpLogEntry[]> {
  const entries = await tx
    .objectStore(STORE_NAME)
    .index("by-round")
    .getAll(roundId);
  return entries.filter((entry) => entry.userId === userId);
}

// 現在のユーザーの操作とベースを、ラウンドごとの組にする。
function groupByRound(
  all: OpLogEntry[],
  bases: StoredBase[],
  userId: string | null,
): Map<string, RoundStoreGroup> {
  const groups = new Map<string, RoundStoreGroup>();
  const group = (roundId: string) => {
    let found = groups.get(roundId);
    if (!found) {
      found = { base: undefined, entries: [] };
      groups.set(roundId, found);
    }
    return found;
  };
  // 主キー`seq`の昇順で返るため、並べ直さない。
  for (const entry of all) {
    if (entry.userId !== userId) continue;
    group(entry.roundId).entries.push(entry);
  }
  for (const stored of bases) {
    if (stored.userId === userId) group(stored.roundId).base = stored.base;
  }
  return groups;
}
