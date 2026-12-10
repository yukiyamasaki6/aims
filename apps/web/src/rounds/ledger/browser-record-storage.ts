// 端末の記録の保存(IndexedDBの`aims-sync`)。配布済みの端末が持つ版10の形(storeの`ops`・`bases`、索引、鍵)のまま開き、読み書きする。
// 状態(記録の表、保存の連鎖)は持たない。書込みの順(ラウンドごとの1本の連鎖)は、記録の所有者が決める。
// 保存先が使えない環境(書込みの失敗を含む)は想定しない。失敗したときは投げ、扱いを足さない。
import {
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
} from "idb";
import type { IndexedDbName } from "@/storage";
import type { SyncOperation } from "../rules";
import {
  keepsRoundBase,
  type RecordBase,
  type RoundBase,
  type StoredGroup,
} from "./core";

const DB_NAME: IndexedDbName = "aims-sync";
// 保存の形を変えたら上げる。上げたときの作り直しの範囲は、`upgradeRecordDatabase`の規則が決める。
const DB_VERSION = 10;
// `ops`の行の形が今と同じになった版。`ops`の形を変えたら、上げた版の番号にする。
const OPS_SHAPE_SINCE = 10;
const OPS = "ops";
const BASES = "bases";

// `ops`の行。保存の後は、確定の印(`confirmedFields`)の書込み以外で変わらない。
type StoredOperation = {
  // 列の順序。保存のときにIndexedDBが採番する(時計に依らない)。
  seq: number;
  // サーバーの冪等性のキー。`operation.eventId`と同じ。
  eventId: string;
  roundId: string;
  userId: string | null;
  // 確定の印。未確定なら無い。確定済みなら、項目に分ける更新は効いた項目(サーバーの関数のキー名)、それ以外の変更はnull。
  confirmedFields?: string[] | null;
  operation: SyncOperation;
};

// `bases`の行。サーバーに無いことの印(null)は保存しない。
type StoredBase = {
  userId: string;
  roundId: string;
  base: RoundBase;
};

interface RecordDb extends DBSchema {
  ops: {
    key: number;
    value: StoredOperation;
    indexes: { "by-event-id": string; "by-round": string };
  };
  bases: {
    key: [string, string];
    value: StoredBase;
  };
}

type RecordTx = IDBPTransaction<RecordDb, ["ops", "bases"], "readwrite">;

export type RecordStorage = {
  // 利用者の全てのラウンドの組を、ラウンドIDごとに、1つの時点の保存から返す。組は写しか変更を持つラウンドだけで、変更は列の順(採番の昇順)である。
  // 別の利用者の行は、保存したまま読まない。利用者がnullなら、利用者の無い行を読む。
  load(userId: string | null): Promise<Map<string, StoredGroup>>;
  // 1つの意図が作った変更を、1つのトランザクションで、渡した順に列の後ろへ足す。
  // `base`(記録の写し)があり、利用者があり、そのラウンドの写しの行が保存に無いときだけ、同じトランザクションで写しも保存する。
  // 保存済みの写しは、別のタブが保存したより新しいものかもしれないため、上書きしない。
  append(
    roundId: string,
    userId: string | null,
    operations: readonly SyncOperation[],
    base?: RecordBase,
  ): Promise<void>;
  // 取得の結果を、1つのトランザクションで受け入れる。写しの新旧は比べず、届いた順に置き換える。
  // `covered`(取得を始める前に確定していた変更)を、保存の確定の印に依らず消す。
  // 写しがnull(サーバーに無い)なら写しの行を消し、残る変更は残す。そうでなければ、保持の規則に当たれば写しを保存し、当たらなければ写しの行を消す。
  commit(
    roundId: string,
    userId: string,
    base: RecordBase,
    covered: readonly string[],
  ): Promise<void>;
  // 送信の結果を、1つのトランザクションで書く。`confirmed`に確定の印を付け(後の印は前の印を上書きする)、`retired`を列から外す。
  // 列に無い変更には何もしない。
  settle(
    confirmed: readonly { eventId: string; appliedFields: string[] | null }[],
    retired: readonly string[],
  ): Promise<void>;
  // ラウンドの写しと変更を、利用者の分だけ、1つのトランザクションで全て消す(保持の終了)。
  drop(roundId: string, userId: string): Promise<void>;
  // 利用者の全ての写しと変更を、1つのトランザクションで消す(退会)。別の利用者と、利用者の無い行は消さない。
  erase(userId: string): Promise<void>;
  // 保存の形を上げる版が別のタブで開いたことの通知。接続を閉じた後に知らせ、以後の読み書きは失敗する。購読者は1つで、解除しない。
  onOutdated(listener: () => void): void;
};

// 版上げの規則。`ops`の行の形が今と同じ版からは、写し(`bases`)と、ほかの全てのstoreを作り直し、未送信の変更(`ops`)を残す。
// `ops`の形が違う版から(と、新しく作るとき)は、移行せずに全てを作り直す。
export function upgradeRecordDatabase(
  database: IDBPDatabase<RecordDb>,
  oldVersion: number,
): void {
  const keepsOperations = oldVersion >= OPS_SHAPE_SINCE;
  for (const name of Array.from(database.objectStoreNames)) {
    if (keepsOperations && name === OPS) continue;
    database.deleteObjectStore(name);
  }
  if (!keepsOperations) {
    const ops = database.createObjectStore(OPS, {
      keyPath: "seq",
      autoIncrement: true,
    });
    ops.createIndex("by-event-id", "eventId", { unique: true });
    ops.createIndex("by-round", "roundId");
  }
  database.createObjectStore(BASES, { keyPath: ["userId", "roundId"] });
}

// 版上げが古い版の接続で塞がれているとき、開く処理は塞ぎが解けるまで終わらない。古い版は、塞いだと知るとすぐ接続を閉じる。
async function openRecordDatabase(
  onClosed: () => void,
): Promise<IDBPDatabase<RecordDb>> {
  const database = await openDB<RecordDb>(DB_NAME, DB_VERSION, {
    upgrade: (opened, oldVersion) => upgradeRecordDatabase(opened, oldVersion),
    blocking() {
      database.close();
      onClosed();
    },
  });
  return database;
}

// 1つのトランザクションで書く。途中で失敗したときは、全てを取り消してから投げる。
async function inTransaction(
  database: Promise<IDBPDatabase<RecordDb>>,
  run: (tx: RecordTx) => Promise<void>,
): Promise<void> {
  const tx = (await database).transaction([OPS, BASES], "readwrite");
  try {
    await run(tx);
    await tx.done;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // 失敗した要求が既にトランザクションを終えていれば、取り消すものは無い。
    }
    await tx.done.catch(() => {});
    throw error;
  }
}

// 利用者のラウンドの変更。`by-round`の索引は、同じラウンドの中で主キー`seq`の昇順に返すため、並べ直さない。
async function roundOperations(
  tx: RecordTx,
  roundId: string,
  userId: string,
): Promise<StoredOperation[]> {
  const rows = await tx.objectStore(OPS).index("by-round").getAll(roundId);
  return rows.filter((row) => row.userId === userId);
}

// 利用者の変更と写しを、ラウンドごとの組にする。
function groupByRound(
  operations: readonly StoredOperation[],
  bases: readonly StoredBase[],
  userId: string | null,
): Map<string, StoredGroup> {
  const groups = new Map<
    string,
    { base: RoundBase | undefined; entries: StoredOperation[] }
  >();
  const groupOf = (roundId: string) => {
    let found = groups.get(roundId);
    if (!found) {
      found = { base: undefined, entries: [] };
      groups.set(roundId, found);
    }
    return found;
  };
  // 主キー`seq`の昇順で返るため、並べ直さない。
  for (const row of operations) {
    if (row.userId === userId) groupOf(row.roundId).entries.push(row);
  }
  for (const row of bases) {
    if (row.userId === userId) groupOf(row.roundId).base = row.base;
  }
  return groups;
}

async function commitFetched(
  tx: RecordTx,
  fetched: {
    roundId: string;
    userId: string;
    base: RecordBase;
    covered: readonly string[];
  },
): Promise<void> {
  const { roundId, userId, base, covered } = fetched;
  const ops = tx.objectStore(OPS);
  const remaining: StoredOperation[] = [];
  for (const row of await roundOperations(tx, roundId, userId)) {
    if (covered.includes(row.eventId)) await ops.delete(row.seq);
    else remaining.push(row);
  }
  const bases = tx.objectStore(BASES);
  // 保持の規則は変更が残れば当たるので、写しの行を消すときは、残る変更が無い。
  if (base === null || !keepsRoundBase(base, remaining)) {
    await bases.delete([userId, roundId]);
    return;
  }
  await bases.put({ userId, roundId, base });
}

// IndexedDBは、範囲の重なる読み書きのトランザクションを、作った順に実行する。作る順は呼んだ順(同じ接続を待つ順)なので、追記は呼んだ順に採番される。
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 接続を1つ持ち、保存の操作を並べるファクトリで、各操作は1つのトランザクションの短い手順である。外へ分けると、操作ごとの手順が名前だけの関数に散る。
export function createRecordStorage(): RecordStorage {
  let opened: Promise<IDBPDatabase<RecordDb>> | undefined;
  let notifyOutdated = () => {};
  const database = () => {
    opened ??= openRecordDatabase(() => notifyOutdated());
    return opened;
  };
  const write = (run: (tx: RecordTx) => Promise<void>) =>
    inTransaction(database(), run);

  return {
    async load(userId) {
      const tx = (await database()).transaction([OPS, BASES], "readonly");
      const [operations, bases] = await Promise.all([
        tx.objectStore(OPS).getAll(),
        tx.objectStore(BASES).getAll(),
      ]);
      await tx.done;
      return groupByRound(operations, bases, userId);
    },
    append(roundId, userId, operations, base) {
      return write(async (tx) => {
        const ops = tx.objectStore(OPS);
        for (const operation of operations) {
          // `seq`は保存のときに採番されるため、保存する値の型に合わせて断言する。
          await ops.add({
            eventId: operation.eventId,
            roundId,
            userId,
            operation,
          } as StoredOperation);
        }
        if (!base || userId === null) return;
        const bases = tx.objectStore(BASES);
        if ((await bases.getKey([userId, roundId])) !== undefined) return;
        await bases.put({ userId, roundId, base });
      });
    },
    commit(roundId, userId, base, covered) {
      return write((tx) =>
        commitFetched(tx, { roundId, userId, base, covered }),
      );
    },
    settle(confirmed, retired) {
      return write(async (tx) => {
        const ops = tx.objectStore(OPS);
        const byEventId = ops.index("by-event-id");
        for (const { eventId, appliedFields } of confirmed) {
          const row = await byEventId.get(eventId);
          if (row) await ops.put({ ...row, confirmedFields: appliedFields });
        }
        for (const eventId of retired) {
          const key = await byEventId.getKey(eventId);
          if (key !== undefined) await ops.delete(key);
        }
      });
    },
    drop(roundId, userId) {
      return write(async (tx) => {
        const ops = tx.objectStore(OPS);
        for (const row of await roundOperations(tx, roundId, userId)) {
          await ops.delete(row.seq);
        }
        await tx.objectStore(BASES).delete([userId, roundId]);
      });
    },
    erase(userId) {
      return write(async (tx) => {
        const ops = tx.objectStore(OPS);
        for (const row of await ops.getAll()) {
          if (row.userId === userId) await ops.delete(row.seq);
        }
        const bases = tx.objectStore(BASES);
        for (const key of await bases.getAllKeys()) {
          if (key[0] === userId) await bases.delete(key);
        }
      });
    },
    onOutdated(listener) {
      notifyOutdated = listener;
    },
  };
}
