// 端末の記録の保存(IndexedDBの`aims-sync`)。配布済みの端末が持つ形(storeの`ops`・`bases`、索引、鍵)のまま開き、読み書きする。
// 状態(記録の表、保存の連鎖)は持たない。書込みの順(ラウンドごとの1本の連鎖)は、記録の所有者が決める。
// 保存先が使えない環境(書込みの失敗を含む)は想定しない。失敗したときは投げ、扱いを足さない。
import {
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
  type StoreNames,
} from "idb";
import {
  currentVersion,
  type IndexedDbName,
  type ShapeHistory,
  type ShapeRule,
  type ShapeStep,
  stepsAfter,
} from "@/storage";
import type { SyncOperation } from "../rules";
import {
  keepsRoundBase,
  type RecordBase,
  type RoundBase,
  type StoredGroup,
} from "./core";

const DB_NAME: IndexedDbName = "aims-sync";
const OPS = "ops";
const BASES = "bases";
const RECORD_STORES = [OPS, BASES] as const;
type RecordStoreName = (typeof RECORD_STORES)[number];

// storeの鍵と索引の定義。
type StoreDefinition = {
  keyPath: string | string[];
  autoIncrement?: boolean;
  // 索引の名前ごとの定義。
  indexes?: Record<string, { keyPath: string; unique?: boolean }>;
};

// `aims-sync`の形の版の規則の表。データベースの版を、2つのstoreの形の版として共有する。
// `stores`は床の形で、段は鍵・索引を変えるときだけ、その段の後の形をstoreごとに持つ。
export type RecordShapeHistory = ShapeHistory<RecordStoreName> & {
  stores: Record<RecordStoreName, StoreDefinition>;
  steps: readonly RecordShapeStep[];
};
type RecordShapeStep = ShapeStep<RecordStoreName> & {
  stores?: Partial<Record<RecordStoreName, StoreDefinition>>;
};

// 前の版の`ops`の行のうち、変換が読む形。変換は形の変わる操作だけを書き換え、ほかの項目と操作は、形を問わずそのまま移す。
type PreviousOperationRow = {
  operation: {
    type: string;
    distances?: Record<string, unknown>[];
  } & Record<string, unknown>;
} & Record<string, unknown>;

// 版11→12の`ops`の変換。作成の操作に、ラウンドの種類(target)と距離の入力方式(shots)を補う。版11の操作は、項目が無いだけで、補った値と同じ意味で送られていた。
function withCreationModes(row: PreviousOperationRow): PreviousOperationRow {
  const { operation } = row;
  if (operation.type === "round.created") {
    return {
      ...row,
      operation: {
        ...operation,
        mode: "target",
        distances: (operation.distances ?? []).map((distance) => ({
          ...distance,
          mode: "shots",
        })),
      },
    };
  }
  if (operation.type === "distance.created") {
    return { ...row, operation: { ...operation, mode: "shots" } };
  }
  return row;
}

// 版12→13の`ops`の変換。矢の記録の操作に、着弾位置の無いこと(`x`・`y`がnull)を補う。版12の記録の操作は、着弾位置を持たない矢を記録していたので、補った値と同じ意味である。
function withShotPositions(row: PreviousOperationRow): PreviousOperationRow {
  if (row.operation.type !== "shot.recorded") return row;
  return { ...row, operation: { ...row.operation, x: null, y: null } };
}

// 保存の形を変えたら、段を足して`ops`と`bases`の扱いを決める。床(10)は`ops`を段で今の形へ移せる最も古い版で、それより前の端末は全て作り直す。
// 版12: ラウンドの種類と射数、距離の入力方式と小計を足した。`ops`は作成の操作に種類と入力方式を補い、`bases`は新しい項目を持たないため消す(取得し直す)。
// 版13: 矢の着弾位置を足した。`ops`は矢の記録の操作に着弾位置の無いことを補い、`bases`は別の端末で記録した着弾位置を持たないため消す(取得し直す)。
// 版14: ラウンドの区分・天気・風を足した。`ops`はそのままにし(設定の保存の変更は、キーが無ければ項目を変えない)、`bases`は別の端末で設定した値を持たないため消す(取得し直す)。
const RECORD_SHAPE_HISTORY: RecordShapeHistory = {
  floor: 10,
  stores: {
    ops: {
      keyPath: "seq",
      autoIncrement: true,
      indexes: {
        "by-event-id": { keyPath: "eventId", unique: true },
        "by-round": { keyPath: "roundId" },
      },
    },
    bases: { keyPath: ["userId", "roundId"] },
  },
  steps: [
    { version: 11, rules: { bases: { kind: "erase" } } },
    {
      version: 12,
      rules: {
        ops: { kind: "convert", convert: withCreationModes },
        bases: { kind: "erase" },
      },
    },
    {
      version: 13,
      rules: {
        ops: { kind: "convert", convert: withShotPositions },
        bases: { kind: "erase" },
      },
    },
    { version: 14, rules: { bases: { kind: "erase" } } },
  ],
};

// 表の最後の段の版。手で書かない。
const DB_VERSION = currentVersion(RECORD_SHAPE_HISTORY);

// `ops`の行。保存の後は、確定の印(`confirmedFields`)の書込み以外で変わらない。
type StoredOperation = {
  // 列の順序。保存のときにIndexedDBが採番する(時計に依らない)。
  seq: number;
  // サーバーの冪等性のキー。`operation.eventId`と同じ。
  eventId: string;
  roundId: string;
  userId: string;
  // 確定の印。未確定なら無い。確定済みなら、項目に分ける更新は効いた項目(サーバーの関数のキー名)、矢の記録は点数、射手の番号、着弾位置(`score`・`shooter_number`・`position`)、それ以外の変更はnull。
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
  // 別の利用者の行は、保存したまま読まない。
  load(userId: string): Promise<Map<string, StoredGroup>>;
  // 1つの意図が作った変更を、1つのトランザクションで、渡した順に列の後ろへ足す。
  // `base`(記録の写し)があり、そのラウンドの写しの行が保存に無いときだけ、同じトランザクションで写しも保存する。
  // 保存済みの写しは、別のタブが保存したより新しいものかもしれないため、上書きしない。
  append(
    roundId: string,
    userId: string,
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
  // 利用者の全ての写しと変更を、1つのトランザクションで消す(退会)。別の利用者の行は消さない。
  erase(userId: string): Promise<void>;
  // 保存の形を上げる版が別のタブで開いたことの通知。接続を閉じた後に知らせ、以後の読み書きは失敗する。購読者は1つで、解除しない。
  onOutdated(listener: () => void): void;
};

// 版の更新のトランザクション(`openDB`の`upgrade`が渡す)。
type UpgradeTx = IDBPTransaction<
  RecordDb,
  StoreNames<RecordDb>[],
  "versionchange"
>;

function createStore(
  database: IDBPDatabase<RecordDb>,
  name: RecordStoreName,
  definition: StoreDefinition,
): void {
  const store = database.createObjectStore(name, {
    keyPath: definition.keyPath,
    autoIncrement: definition.autoIncrement,
  });
  for (const [index, { keyPath, unique }] of Object.entries(
    definition.indexes ?? {},
  )) {
    // 索引の名前は段ごとの定義が決めるため、現在の型の索引の名前に限らない。
    store.createIndex(index as never, keyPath, { unique });
  }
}

// 変換の関数で行を移す。投げた行だけを落とす。
function convertRows(
  rows: readonly unknown[],
  convert: (previous: never) => unknown,
): unknown[] {
  return rows.flatMap((row) => {
    try {
      return [convert(row as never)];
    } catch {
      return [];
    }
  });
}

// 1つの段の、1つのstoreの扱いを適用する。鍵・索引を定義し直す段では、行を保ったままstoreを作り直す。
// 変換の段で行の鍵が変わっても古い行が残らないよう、行を全て消してから書き直す。
// 自動採番の続きは、行を消す経路(`clear`)では保たれる。定義し直す経路ではstoreを作り直すので採番が初めに戻り、書き直した行の最大の`seq`の次から続く。`seq`は昇順の並びにだけ使うため、どちらでも動作は変わらない。
async function applyStep(
  database: IDBPDatabase<RecordDb>,
  transaction: UpgradeTx,
  name: RecordStoreName,
  rule: ShapeRule | undefined,
  redefined: StoreDefinition | undefined,
): Promise<void> {
  if ((rule === undefined || rule.kind === "keep") && !redefined) return;
  const rows =
    rule?.kind === "erase" ? [] : await transaction.objectStore(name).getAll();
  const next =
    rule?.kind === "convert" ? convertRows(rows, rule.convert) : rows;
  if (redefined) {
    database.deleteObjectStore(name);
    createStore(database, name, redefined);
  } else {
    await transaction.objectStore(name).clear();
  }
  const store = transaction.objectStore(name);
  // 行の形は段ごとの定義が決めるため、現在の型の行に限らない。
  for (const row of next) await store.put(row as never);
}

// 版の更新。表の段を、保存の版の次から現在の版まで順に適用する。床より前(新規を含む)の保存は、全てのstoreを床の形で作り直してから全ての段を当てる。
// 現在の定義に無いstoreは消す。全てを版の更新の1つのトランザクションで行い、途中で失敗したら取り消して古い版のまま残す(開く処理は失敗する)。
export async function upgradeRecordDatabase(
  database: IDBPDatabase<RecordDb>,
  transaction: UpgradeTx,
  oldVersion: number,
  history: RecordShapeHistory = RECORD_SHAPE_HISTORY,
): Promise<void> {
  try {
    const { rebuild, steps } = stepsAfter(history, oldVersion);
    const known: readonly string[] = RECORD_STORES;
    for (const name of Array.from(database.objectStoreNames)) {
      if (rebuild || !known.includes(name)) database.deleteObjectStore(name);
    }
    if (rebuild) {
      for (const name of RECORD_STORES) {
        createStore(database, name, history.stores[name]);
      }
    }
    for (const step of steps) {
      for (const name of RECORD_STORES) {
        await applyStep(
          database,
          transaction,
          name,
          step.rules[name],
          step.stores?.[name],
        );
      }
    }
  } catch {
    try {
      transaction.abort();
    } catch {
      // 既に中止・終了したトランザクションは、取り消すものが無い。
    }
  }
}

// 版上げが古い版の接続で塞がれているとき、開く処理は塞ぎが解けるまで終わらない。古い版は、塞いだと知るとすぐ接続を閉じる。
async function openRecordDatabase(
  onClosed: () => void,
): Promise<IDBPDatabase<RecordDb>> {
  const database = await openDB<RecordDb>(DB_NAME, DB_VERSION, {
    upgrade: (opened, oldVersion, _newVersion, transaction) =>
      void upgradeRecordDatabase(opened, transaction, oldVersion),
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
  userId: string,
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
        if (!base) return;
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
