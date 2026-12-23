// 端末の記録の保存(IndexedDB)の、テストの準備。実物の保存の代わりに`fake-indexeddb`を使う。
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { roundTables, roundUpdated } from "../rules/round-op-test-helpers";
import { createRecordStorage } from "./browser-record-storage";

const DATABASE_NAME = "aims-sync";

// テストごとに、空のIndexedDBへ替える。
export function resetIndexedDb(): void {
  globalThis.indexedDB = new IDBFactory();
}

// 保存のstoreの定義(名前、鍵、採番、索引)。
const STORES = [
  {
    name: "bases",
    keyPath: ["userId", "roundId"],
    autoIncrement: false,
    indexes: [],
  },
  {
    name: "ops",
    keyPath: "seq",
    autoIncrement: true,
    indexes: [
      {
        name: "by-event-id",
        keyPath: "eventId",
        unique: true,
        multiEntry: false,
      },
      {
        name: "by-round",
        keyPath: "roundId",
        unique: false,
        multiEntry: false,
      },
    ],
  },
];

// 現在の版(14)の、storeの定義。
export const CURRENT_DEFINITIONS = { version: 14, stores: STORES };

// 版11までの形の`ops`の行(鍵`seq`を除く)。変更は現在の型や補助から作らず、版11の形をリテラルで書く(現在の型に項目が足されると補助の出力も変わり、変換を経ずに通るため)。
// 作成の操作は、ラウンドの種類と距離の入力方式を持たない。`seq`は欠番を持つ。
function version11OpsRows(userId: string) {
  return [
    {
      seq: 1,
      eventId: "e-1",
      roundId: "round-1",
      userId,
      operation: {
        type: "round.created",
        eventId: "e-1",
        roundId: "round-1",
        name: "",
        roundDate: "2026-09-29",
        format: "outdoor",
        bowType: "recurve",
        creatorUserId: userId,
        distances: [
          {
            eventId: "e-created-d-1",
            id: "d-1",
            positionKey: "a",
            distance: 70,
            isMarked: true,
            totalEnds: 6,
            arrowsPerEnd: 6,
            targetFaceId: "a1000000-0000-0000-0000-000000000001",
          },
          {
            eventId: "e-created-d-2",
            id: "d-2",
            positionKey: "b",
            distance: 50,
            isMarked: true,
            totalEnds: 6,
            arrowsPerEnd: 6,
            targetFaceId: "a1000000-0000-0000-0000-000000000001",
          },
        ],
      },
    },
    {
      seq: 2,
      eventId: "e-2",
      roundId: "round-1",
      userId,
      confirmedFields: null,
      operation: {
        type: "distance.created",
        eventId: "e-2",
        id: "d-3",
        roundId: "round-1",
        positionKey: "c",
        distance: 30,
        totalEnds: 6,
        arrowsPerEnd: 6,
        targetFaceId: "a1000000-0000-0000-0000-000000000001",
        isMarked: true,
      },
    },
    {
      seq: 5,
      eventId: "e-5",
      roundId: "round-1",
      userId,
      operation: {
        type: "round.updated",
        eventId: "e-5",
        roundId: "round-1",
        changes: { name: "午後練習" },
      },
    },
    {
      seq: 7,
      eventId: "e-7",
      roundId: "round-1",
      userId,
      confirmedFields: ["score", "shooter_number"],
      operation: {
        type: "shot.recorded",
        eventId: "e-7",
        distanceId: "d-1",
        endNumber: 1,
        shotNumber: 1,
        scoreStr: "10",
        scoreInt: 10,
        shooterNumber: 1,
      },
    },
  ];
}

// 版12の形の`ops`の行。版11の行の作成の操作に、ラウンドの種類と距離の入力方式を持たせた形。
function version12OpsRows(userId: string) {
  return version11OpsRows(userId).map((row) => {
    const operation = row.operation as Record<string, unknown>;
    if (operation.type === "round.created") {
      const distances = operation.distances as Record<string, unknown>[];
      return {
        ...row,
        operation: {
          ...operation,
          mode: "target",
          distances: distances.map((d) => ({ ...d, mode: "shots" })),
        },
      };
    }
    if (operation.type === "distance.created") {
      return { ...row, operation: { ...operation, mode: "shots" } };
    }
    return row;
  });
}

// 版13と版14の形の`ops`の行(版14は`ops`を変えない)。版12の行の矢の記録の操作に、着弾位置の無いこと(`x`・`y`のnull)を持たせた形。
function version13OpsRows(userId: string) {
  return version12OpsRows(userId).map((row) => {
    const operation = row.operation as Record<string, unknown>;
    return operation.type === "shot.recorded"
      ? { ...row, operation: { ...operation, x: null, y: null } }
      : row;
  });
}

// 床(版10)と同じstoreの形の版の保存を、利用者の変更(欠番のある`seq`)と写しとともに作る。`otherStore`なら、定義に無い名前のstoreと行も置く。
async function seedFloorShape(
  version: number,
  userId: string,
  { otherStore = false }: { otherStore?: boolean },
): Promise<void> {
  const database = await openDB(DATABASE_NAME, version, {
    upgrade(opened) {
      if (otherStore) opened.createObjectStore("other", { keyPath: "id" });
      for (const store of STORES) {
        const created = opened.createObjectStore(store.name, {
          keyPath: store.keyPath,
          autoIncrement: store.autoIncrement,
        });
        for (const index of store.indexes) {
          created.createIndex(index.name, index.keyPath, {
            unique: index.unique,
            multiEntry: index.multiEntry,
          });
        }
      }
    },
  });
  const rows =
    version >= 13
      ? version13OpsRows(userId)
      : version >= 12
        ? version12OpsRows(userId)
        : version11OpsRows(userId);
  for (const row of rows) await database.put("ops", row);
  await database.put("bases", {
    userId,
    roundId: "round-1",
    base: { tables: roundTables({ name: "saved" }) },
  });
  if (otherStore) await database.put("other", { id: "other-1" });
  database.close();
}

// 床の版(10)の保存。変更は版11と同じ形。
export function seedVersion10(
  userId: string,
  options: { otherStore?: boolean } = {},
): Promise<void> {
  return seedFloorShape(10, userId, options);
}

// 前の版(11)の保存。作成の操作は、ラウンドの種類と距離の入力方式を持たない。
export function seedVersion11(userId: string): Promise<void> {
  return seedFloorShape(11, userId, {});
}

// 前の版(12)の保存。矢の記録の操作は、着弾位置の項目を持たない。
export function seedVersion12(userId: string): Promise<void> {
  return seedFloorShape(12, userId, {});
}

// 前の版(13)の保存。ラウンドの写しは、区分・天気・風を持たない。
export function seedVersion13(userId: string): Promise<void> {
  return seedFloorShape(13, userId, {});
}

// 現在の版(14)の保存。
export function seedVersion14(userId: string): Promise<void> {
  return seedFloorShape(14, userId, {});
}

// 利用者ごとに1つのラウンドの変更を、現在の版の保存へ書く。
export async function seedRecordsOf(...userIds: string[]): Promise<void> {
  const storage = createRecordStorage();
  for (const userId of userIds) {
    const roundId = `round-of-${userId}`;
    await storage.append(roundId, userId, [
      roundUpdated({ eventId: `e-${userId}`, roundId }),
    ]);
  }
}

// 保存の全ての行を、storeごとに、鍵と値の組で読む(保存の形を確かめるため)。
export async function readRawStorage(): Promise<
  Record<string, { key: unknown; value: unknown }[]>
> {
  const database = await openDB(DATABASE_NAME);
  const raw: Record<string, { key: unknown; value: unknown }[]> = {};
  for (const name of Array.from(database.objectStoreNames)) {
    const keys = await database.getAllKeys(name);
    const values = await database.getAll(name);
    raw[name] = keys.map((key, i) => ({ key, value: values[i] }));
  }
  database.close();
  return raw;
}

// 保存のstoreの定義(名前、鍵、採番、索引)。
export async function readStoreDefinitions() {
  const database = await openDB(DATABASE_NAME);
  const tx = database.transaction(Array.from(database.objectStoreNames));
  const definitions = Array.from(database.objectStoreNames).map((name) => {
    const store = tx.objectStore(name);
    return {
      name,
      keyPath: store.keyPath,
      autoIncrement: store.autoIncrement,
      indexes: Array.from(store.indexNames).map((indexName) => {
        const index = store.index(indexName);
        return {
          name: indexName,
          keyPath: index.keyPath,
          unique: index.unique,
          multiEntry: index.multiEntry,
        };
      }),
    };
  });
  await tx.done;
  const { version } = database;
  database.close();
  return { version, stores: definitions };
}
