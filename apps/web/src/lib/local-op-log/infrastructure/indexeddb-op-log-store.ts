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
  StreamBase,
  StreamGroup,
  StreamRules,
} from "../contract/op-log-store";

const DB_NAME = "aims-sync";
// 保存の形を変えたら上げる。更新では、以前の内容を移行せずに全てのstoreを作り直す。
const DB_VERSION = 8;
const STORE_NAME = "ops";
const BASE_STORE_NAME = "bases";
// 利用者の今の同期の世代を置く、`bases`の行の`streamId`。列のIDと重ならない予約の値で、この行は列として扱わない。
const GENERATION_ROW_ID = "sync-generation";

type StoredBase<Base> = {
  startedAt: number;
  // この欄の無い行は、世代がnullのときに取得したベース。
  generation?: string | null;
  base: Base;
  userId: string;
  streamId: string;
};

type StoredGeneration = {
  generation: string | null;
  userId: string;
  streamId: typeof GENERATION_ROW_ID;
};

interface OpLogDb<Op extends OpBase, Base> extends DBSchema {
  ops: {
    key: number;
    value: OpLogEntry<Op>;
    indexes: { "by-event-id": string; "by-stream": string };
  };
  bases: {
    key: [string, string];
    value: StoredBase<Base> | StoredGeneration;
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
            await putAppendedBase(
              tx,
              rules,
              entry.streamId,
              entry.userId,
              base,
            );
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
      return {
        streams: groupByStream(all, bases.filter(isBaseRow), userId),
        generation: generationOf(
          bases.find((row) => !isBaseRow(row) && row.userId === userId),
        ),
      };
    },
    adoptSyncGeneration(userId, generation) {
      return inTransaction((tx) => replaceGeneration(tx, userId, generation));
    },
    commit(streamId, userId, fetched) {
      return inTransaction((tx) =>
        commitBase(tx, rules, streamId, userId, fetched),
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

function isBaseRow<Base>(
  row: StoredBase<Base> | StoredGeneration,
): row is StoredBase<Base> {
  return row.streamId !== GENERATION_ROW_ID;
}

// 行の無い利用者と、欄の無い行の世代はnull。
function generationOf(row: { generation?: string | null } | undefined) {
  return row?.generation ?? null;
}

async function currentGeneration<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, IDBTransactionMode>,
  userId: string,
): Promise<string | null> {
  const bases = tx.objectStore(BASE_STORE_NAME);
  return generationOf(await bases.get([userId, GENERATION_ROW_ID]));
}

// 列のベースの行。列のIDは予約の値と重ならないため、世代の行は返らない。
async function storedBase<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, IDBTransactionMode>,
  userId: string,
  streamId: string,
): Promise<StoredBase<Base> | undefined> {
  const row = await tx.objectStore(BASE_STORE_NAME).get([userId, streamId]);
  return row && isBaseRow(row) ? row : undefined;
}

// 追記とともに渡されたベースを保存する。今の世代と違うベース(古い写し)は書かない。
async function putAppendedBase<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, "readwrite">,
  rules: StreamRules<Op, Base>,
  streamId: string,
  userId: string,
  { startedAt, generation, base }: StreamBase<Base>,
) {
  if (base === null) return;
  if (generation !== (await currentGeneration(tx, userId))) return;
  const stored = await storedBase(tx, userId, streamId);
  if (stored && stored.startedAt >= startedAt) return;
  const entries = await streamEntries(tx, streamId, userId);
  if (!rules.keeps(base, entries)) return;
  await tx
    .objectStore(BASE_STORE_NAME)
    .put({ userId, streamId, startedAt, generation, base });
}

// 確定済みの操作は、前の世代のサーバーの状態の写しのため消す。ベースの行は、付いた世代が今と違うため、古い写しになる。
async function replaceGeneration<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, "readwrite">,
  userId: string,
  generation: string | null,
) {
  if (generation === (await currentGeneration(tx, userId))) return;
  const ops = tx.objectStore(STORE_NAME);
  for (const entry of await ops.getAll()) {
    if (entry.userId === userId && entry.ackedRevision !== undefined) {
      await ops.delete(entry.seq);
    }
  }
  await tx
    .objectStore(BASE_STORE_NAME)
    .put({ userId, streamId: GENERATION_ROW_ID, generation });
}

// 取得したベースを列へ反映する。
async function commitBase<Op extends OpBase, Base>(
  tx: OpLogTx<Op, Base, "readwrite">,
  rules: StreamRules<Op, Base>,
  streamId: string,
  userId: string,
  fetched: StreamBase<Base>,
) {
  if (fetched.generation !== (await currentGeneration(tx, userId))) return;
  const stored = await storedBase(tx, userId, streamId);
  if (stored && isStaleFetch(stored, fetched, rules)) return;
  const bases = tx.objectStore(BASE_STORE_NAME);
  const ops = tx.objectStore(STORE_NAME);
  const { startedAt, generation, base } = fetched;
  const entries = await streamEntries(tx, streamId, userId);
  const remaining = await pruneReflected(ops, entries, base, rules.reflects);
  // サーバーに無い(null)ときは、印を保存せずベースの行を消す。未送信の操作は残る。
  if (base === null) {
    await bases.delete([userId, streamId]);
    return;
  }
  if (rules.keeps(base, remaining)) {
    await bases.put({ userId, streamId, startedAt, generation, base });
    return;
  }
  await deleteStream(ops, bases, remaining, userId, streamId);
}

// 保存済みより古い取得か。古ければ、何も変えない。取得の世代は今の世代である。
function isStaleFetch<Op extends OpBase, Base>(
  stored: StoredBase<Base>,
  { startedAt, generation, base }: StreamBase<Base>,
  rules: StreamRules<Op, Base>,
): boolean {
  // 保存済みより古い取得。
  if (stored.startedAt > startedAt) return true;
  // 開始時刻が新しくても、保存済みのベースよりrevisionが古い状態を返した取得は、何も変えない。
  // 保存済みが古い写しのときは、revisionを比べない。
  return (
    generationOf(stored) === generation &&
    base !== null &&
    rules.isOlder(stored.base, base)
  );
}

// 保持の規則に当たらない組は、未送信の操作が無い(あれば必ず当たる)ため、ベースも操作も丸ごと消す。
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

// ベースに反映済みの操作を消し、残りを返す。
async function pruneReflected<Op extends OpBase, Base>(
  ops: { delete: (key: number) => Promise<void> },
  entries: OpLogEntry<Op>[],
  base: Base | null,
  reflects: StreamRules<Op, Base>["reflects"],
): Promise<OpLogEntry<Op>[]> {
  const remaining: OpLogEntry<Op>[] = [];
  for (const entry of entries) {
    if (reflects(base, entry)) await ops.delete(entry.seq);
    else remaining.push(entry);
  }
  return remaining;
}

function toStreamBase<Base>(
  stored: StoredBase<Base> | undefined,
): StreamBase<Base> | undefined {
  return (
    stored && {
      startedAt: stored.startedAt,
      generation: generationOf(stored),
      base: stored.base,
    }
  );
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
    if (stored.userId === userId) {
      group(stored.streamId).base = toStreamBase(stored);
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
