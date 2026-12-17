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

// 現在の版(11)の、storeの定義。
export const CURRENT_DEFINITIONS = { version: 11, stores: STORES };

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
  for (const seq of [1, 2, 5]) {
    await database.put("ops", {
      seq,
      eventId: `e-${seq}`,
      roundId: "round-1",
      userId,
      operation: roundUpdated({ eventId: `e-${seq}`, roundId: "round-1" }),
    });
  }
  await database.put("bases", {
    userId,
    roundId: "round-1",
    base: { tables: roundTables({ name: "saved" }) },
  });
  if (otherStore) await database.put("other", { id: "other-1" });
  database.close();
}

// 変更の形が現在と同じ前の版(10)の保存。
export function seedVersion10(
  userId: string,
  options: { otherStore?: boolean } = {},
): Promise<void> {
  return seedFloorShape(10, userId, options);
}

// 現在の版(11)の保存。
export function seedVersion11(userId: string): Promise<void> {
  return seedFloorShape(11, userId, {});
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
