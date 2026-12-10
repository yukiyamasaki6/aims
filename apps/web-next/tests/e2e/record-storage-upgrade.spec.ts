import { expect, test } from "@playwright/test";
import { waitForHydration } from "../../../web/tests/e2e/helpers/auth";
import { createPreparedUser } from "../../../web/tests/e2e/helpers/round-fixtures";

// 端末の記録の保存(IndexedDBの`aims-sync`)の版上げの規則を、実際のブラウザで確かめる(段4の未確認事項c)。
// 旧い仕様(apps/web/tests/e2e)には版上げを当てる項目が無いため、新しい側だけの仕様として置く。切り替え(段9)で旧い仕様と同じ場所へ移す。
// 規則：`ops`の行の形が今と同じになった版(10)より前の版からは、全てのストアを作り直す。同じ形の版からは、写し(`bases`)だけを作り直す(次に版を上げるまで働かない)。

type StoreShape = {
  name: string;
  keyPath: string | string[] | null;
  indexes: string[];
  rows: number;
};

// 端末の保存の版、ストアの形と行の数を読む。
function readDatabase(page: import("@playwright/test").Page) {
  return page.evaluate(
    () =>
      new Promise<{ version: number; stores: StoreShape[] }>(
        (resolve, reject) => {
          const open = indexedDB.open("aims-sync");
          open.onerror = () => reject(open.error);
          open.onsuccess = async () => {
            const db = open.result;
            const names = Array.from(db.objectStoreNames).sort();
            const stores: StoreShape[] = [];
            for (const name of names) {
              const store = db.transaction(name, "readonly").objectStore(name);
              const rows = await new Promise<number>((done) => {
                const count = store.count();
                count.onsuccess = () => done(count.result);
              });
              stores.push({
                name,
                keyPath: store.keyPath,
                indexes: Array.from(store.indexNames).sort(),
                rows,
              });
            }
            db.close();
            resolve({ version: db.version, stores });
          };
        },
      ),
  );
}

test("版10より前の端末の保存は、開いたときに今の形で作り直され、その後の変更を保存できる", async ({
  page,
}) => {
  // Given: サインインした利用者の端末に、版9の保存(形の違う`ops`と、今は無いストア)がある。
  await createPreparedUser(page, "e2e-upgrade");
  await page.goto("/logo.svg");
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const removal = indexedDB.deleteDatabase("aims-sync");
        removal.onerror = () => reject(removal.error);
        removal.onsuccess = () => {
          const open = indexedDB.open("aims-sync", 9);
          open.onupgradeneeded = () => {
            const db = open.result;
            db.createObjectStore("ops", { keyPath: "id" }).put({
              id: "legacy-1",
              kind: "legacy",
            });
            db.createObjectStore("legacy-rounds", { keyPath: "id" });
          };
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );

  // When: アプリを開く。
  await page.goto("/rounds");
  await waitForHydration(page);

  // Then: 版10の形で作り直され、版9の行と、今は無いストアは残らない。
  await expect.poll(async () => (await readDatabase(page)).version).toBe(10);
  expect((await readDatabase(page)).stores).toEqual([
    { name: "bases", keyPath: ["userId", "roundId"], indexes: [], rows: 0 },
    {
      name: "ops",
      keyPath: "seq",
      indexes: ["by-event-id", "by-round"],
      rows: 0,
    },
  ]);

  // When: ラウンドを始める。
  await page.goto("/rounds/new");
  await waitForHydration(page);
  await page.getByTestId("round-start-button").click();
  await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]{36}$/);
  await waitForHydration(page);

  // Then: 作り直した保存に、ラウンドが残る(送信の確定の前は`ops`の変更、確定の後は`bases`の写し)。
  await expect
    .poll(async () =>
      (await readDatabase(page)).stores.reduce(
        (sum, store) => sum + store.rows,
        0,
      ),
    )
    .toBeGreaterThan(0);
});
