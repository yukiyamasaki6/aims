import {
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
} from "idb";
import type {
  OpBase,
  OpLogEntry,
  OpLogStore,
  StreamGroup,
  StreamRules,
} from "../contract/op-log-store";

const DB_NAME = "aims-sync";
// 保存の形を変えたら上げる。更新では、以前の内容を移行せずに全てのstoreを作り直す。
const DB_VERSION = 8;
const STORE_NAME = "ops";
const BASE_STORE_NAME = "bases";

// `bases`の行。`base`の欄が無い行(以前の版が置いた予約の行)は、列のベースとして読まず、消しもしない。
// 以前の版が書いた行にある、ほかの欄(取得の開始時刻など)は読まない。
type StoredBase<Base> = {
  base?: Base;
  userId: string;
  streamId: string;
};

interface OpLogDb<Op extends OpBase, Base> extends DBSchema {
  ops: {
    key: number;
    value: OpLogEntry<Op>;
    indexes: { "by-event-id": string; "by-stream": string };
  };
  bases: {
    key: [string, string];
    value: StoredBase<Base>;
  };
}

// versionの更新が古い版の接続で塞がれているとき、開く処理は塞ぎが解けるまで終わらない。
function openOpLogDb<Op extends OpBase, Base>(): Promise<
  IDBPDatabase<OpLogDb<Op, Base>>
> {
  return openDB<OpLogDb<Op, Base>>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      for (const name of Array.from(database.objectStoreNames)) {
        database.deleteObjectStore(name);
      }
      const store = database.createObjectStore(STORE_NAME, {
        keyPath: "seq",
        autoIncrement: true,
      });
      store.createIndex("by-event-id", "eventId", { unique: true });
      store.createIndex("by-stream", "streamId");
      database.createObjectStore(BASE_STORE_NAME, {
        keyPath: ["userId", "streamId"],
      });
    },
  });
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 開いたDBと追記の順序を閉じ込めるファクトリで、閉じ込めた状態を使わない補助(列の読み出しと組み分け)はモジュールへ出した。残りは、内側の関数が個々に上限内で、外へ分けると状態を引数で渡すかクラスへ書き換えることになり、責務は分かれず追いにくくなる。
export function createIndexedDbOpLogStore<Op extends OpBase, Base>(
  rules: StreamRules<Op, Base>,
): OpLogStore<Op, Base> {
  type Db = IDBPDatabase<OpLogDb<Op, Base>>;
  let opened: Promise<Db> | undefined;
  const database = () => {
    if (!opened) {
      const attempt = openOpLogDb<Op, Base>();
      opened = attempt;
      attempt.catch(() => {
        if (opened === attempt) opened = undefined;
      });
    }
    return opened;
  };
  // 追記は1つの接続の上で、受け取った順に直列で発行する。
  let appendQueue: Promise<unknown> = Promise.resolve();

  type Tx<Mode extends IDBTransactionMode> = OpLogTx<Op, Base, Mode>;

  // 1つのトランザクションで、書き込みの途中で失敗したときは全て取り消す。
  async function inTransaction<T>(
    run: (tx: Tx<"readwrite">) => Promise<T>,
  ): Promise<T> {
    const db = await database();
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

  return {
    append(entry, base) {
      const result = appendQueue.then(() =>
        inTransaction(async (tx) => {
          // `seq`はautoIncrementが保存時に付けるため、保存する値の型に合わせて断言する。
          const seq = await tx
            .objectStore(STORE_NAME)
            .add(entry as OpLogEntry<Op>);
          if (base && entry.userId !== null) {
            await putAppendedBase(tx, entry.streamId, entry.userId, base);
          }
          return seq;
        }),
      );
      appendQueue = result.catch(() => undefined);
      return result;
    },
    async loadAll(userId) {
      const db = await database();
      const tx = db.transaction([STORE_NAME, BASE_STORE_NAME], "readonly");
      const [all, bases] = await Promise.all([
        tx.objectStore(STORE_NAME).getAll(),
        tx.objectStore(BASE_STORE_NAME).getAll(),
      ]);
      await tx.done;
      return groupByStream(all, bases, userId);
    },
    commit(streamId, userId, base, covered) {
      return inTransaction((tx) =>
        commitBase(tx, rules, { streamId, userId, base, covered }),
      );
    },
    ack(eventId, revision, appliedFields) {
      return inTransaction(async (tx) => {
        const ops = tx.objectStore(STORE_NAME);
        const entry = await ops.index("by-event-id").get(eventId);
        if (!entry || entry.ackedRevision !== undefined) return;
        await ops.put({
          ...entry,
          ackedRevision: revision ?? 0,
          ...(appliedFields ? { ackedFields: appliedFields } : {}),
        });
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
      return inTransaction(async (tx) => {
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

// 列のベース。ベースの行が無いか、`base`の欄が無い行ならundefined。
async function storedBase<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, IDBTransactionMode>,
  userId: string,
  streamId: string,
): Promise<Base | undefined> {
  const row = await tx.objectStore(BASE_STORE_NAME).get([userId, streamId]);
  return row?.base;
}

// 追記とともに渡されたベースを、列のベースが保存に無いときだけ保存する。
async function putAppendedBase<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, "readwrite">,
  streamId: string,
  userId: string,
  base: Base | null,
) {
  if (base === null) return;
  if ((await storedBase(tx, userId, streamId)) !== undefined) return;
  await tx.objectStore(BASE_STORE_NAME).put({ userId, streamId, base });
}

// 取得したベースを列へ反映する。控えた操作を消し、ベースを置き換える。
async function commitBase<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, "readwrite">,
  rules: StreamRules<Op, Base>,
  fetched: {
    streamId: string;
    userId: string;
    base: Base | null;
    covered: readonly string[];
  },
) {
  const { streamId, userId, base, covered } = fetched;
  const bases = tx.objectStore(BASE_STORE_NAME);
  const ops = tx.objectStore(STORE_NAME);
  const remaining: OpLogEntry<Op>[] = [];
  for (const entry of await streamEntries(tx, streamId, userId)) {
    if (covered.includes(entry.eventId)) await ops.delete(entry.seq);
    else remaining.push(entry);
  }
  // サーバーに無い(null)ときは、印を保存せずベースの行を消す。残る操作は残る。
  if (base === null) {
    await bases.delete([userId, streamId]);
    return;
  }
  if (rules.keeps(base, remaining)) {
    await bases.put({ userId, streamId, base });
    return;
  }
  await deleteStream(ops, bases, remaining, userId, streamId);
}

// 保持の規則に当たらない組は、残る操作が無い(あれば必ず当たる)ため、ベースも操作も丸ごと消す。
async function deleteStream(
  ops: { delete: (key: number) => Promise<void> },
  bases: { delete: (key: [string, string]) => Promise<void> },
  remaining: { seq: number }[],
  userId: string,
  streamId: string,
) {
  for (const entry of remaining) await ops.delete(entry.seq);
  await bases.delete([userId, streamId]);
}

type OpLogTx<
  Op extends OpBase,
  Base,
  Mode extends IDBTransactionMode,
> = IDBPTransaction<OpLogDb<Op, Base>, ["ops", "bases"], Mode>;

async function streamEntries<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, IDBTransactionMode>,
  streamId: string,
  userId: string | null,
): Promise<OpLogEntry<Op>[]> {
  const entries = await tx
    .objectStore(STORE_NAME)
    .index("by-stream")
    .getAll(streamId);
  return userEntries(entries, userId);
}

// 現在のユーザーの操作とベースを、列ごとの組にする。
function groupByStream<Op extends OpBase, Base>(
  all: OpLogEntry<Op>[],
  bases: StoredBase<Base>[],
  userId: string | null,
): Map<string, StreamGroup<Op, Base>> {
  const groups = new Map<string, StreamGroup<Op, Base>>();
  const group = (streamId: string) => {
    let found = groups.get(streamId);
    if (!found) {
      found = { base: undefined, entries: [] };
      groups.set(streamId, found);
    }
    return found;
  };
  // 主キー`seq`の昇順で返るため、並べ直さない。
  for (const entry of all) {
    if (entry.userId !== userId) continue;
    group(entry.streamId).entries.push(entry);
  }
  for (const stored of bases) {
    if (stored.userId === userId && stored.base !== undefined) {
      group(stored.streamId).base = stored.base;
    }
  }
  return groups;
}

// 現在のユーザーの操作だけを返す。`by-stream`の索引は同じ列の中で主キー`seq`の昇順に返すため、並べ直さない。
function userEntries<Op extends OpBase>(
  entries: OpLogEntry<Op>[],
  userId: string | null,
): OpLogEntry<Op>[] {
  return entries.filter((entry) => entry.userId === userId);
}
