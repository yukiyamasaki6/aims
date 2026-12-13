// 端末の記録の保存(IndexedDB)の、テストの準備。実物の保存の代わりに`fake-indexeddb`を使う。
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import sample from "./samples/storage-v10.json";

// テストごとに、空のIndexedDBへ替える。
export function resetIndexedDb(): void {
  globalThis.indexedDB = new IDBFactory();
}

// 見本(配布済みの版が書いた版10の保存)の、利用者。
export const SAMPLE_USERS = sample.users;

// 配布済みの版が、見本の保存から利用者ごとに読んだ組(ラウンドIDと、写しと変更)。
const SAMPLE_READ_BY_USER: Record<string, unknown[]> = sample.readByUser;

// 見本を現在の版へ上げた後に読む組。写し(`bases`)は作り直されて無く、未送信の変更と確定の印は残る。
export const SAMPLE_READ_AFTER_UPGRADE: Record<string, unknown[]> =
  Object.fromEntries(
    Object.entries(SAMPLE_READ_BY_USER).map(([userId, groups]) => [
      userId,
      groups.map((group) => ({ ...(group as object), base: undefined })),
    ]),
  );

// 見本の行を、見本のstoreの定義(鍵、採番、索引)のまま入れた版10の保存を作る。配布済みの端末が持つ保存の代わりである。
// 変更の行は見本の`seq`を鍵として入れるため、採番は入れた最大の`seq`の次から続く。
export async function seedSampleStorage(): Promise<void> {
  const { name, version, stores } = sample.database;
  const database = await openDB(name, version, {
    upgrade(opened) {
      for (const store of stores) {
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
  for (const store of stores) {
    for (const row of store.rows) await database.put(store.name, row.value);
  }
  database.close();
}

// 保存の全ての行を、storeごとに、鍵と値の組で読む(保存の形を確かめるため)。
export async function readRawStorage(): Promise<
  Record<string, { key: unknown; value: unknown }[]>
> {
  const database = await openDB(sample.database.name);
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
  const database = await openDB(sample.database.name);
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

// 見本を現在の版(11)へ上げた後の、storeの定義(行を除く)。storeの形は見本(版10)と同じである。
export const SAMPLE_DEFINITIONS = {
  version: 11,
  stores: sample.database.stores.map(({ rows: _rows, ...definition }) => ({
    ...definition,
  })),
};
