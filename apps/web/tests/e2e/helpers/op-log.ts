import { expect, type Page } from "@playwright/test";

type StoredOp = { confirmedFields?: string[] | null };

type StoredBase = {
  roundId: string;
  base?: {
    tables: {
      round: { config: { name: string } };
      owners: { user_id: string; shooter_number: number | null }[];
    };
  };
};

// 端末の保存(IndexedDBの`aims-sync`)の1つのストアの行を読む。byを渡すと、その索引で値の合う行だけを読む。
function readStore<T>(
  page: Page,
  store: "ops" | "bases",
  by?: { index: string; value: string },
): Promise<T[]> {
  return page.evaluate(
    ({ store, by }) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open("aims-sync");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const source = db.transaction(store, "readonly").objectStore(store);
          const request = by
            ? source.index(by.index).getAll(by.value)
            : source.getAll();
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result);
          };
        };
      }),
    { store, by },
  );
}

// 端末の操作の列に残る、ラウンドの操作。
function roundOps(page: Page, roundId: string) {
  return readStore<StoredOp>(page, "ops", {
    index: "by-round",
    value: roundId,
  });
}

// 端末に保存されたラウンドのベース。
async function storedBase(page: Page, roundId: string) {
  const rows = await readStore<StoredBase>(page, "bases");
  return rows.find((row) => row.roundId === roundId)?.base;
}

// ラウンドの全ての操作に、端末の列で送信の確定が保存されるまで待つ。画面を読み込み直す前に、再送が残らないことを確かめる。
export async function expectNoUnackedOps(page: Page, roundId: string) {
  await expect
    .poll(async () => {
      const ops = await roundOps(page, roundId);
      return ops.filter((op) => op.confirmedFields === undefined).length;
    })
    .toBe(0);
}

// ラウンドの操作が、送信の結果の処理(確定または破棄)で端末の列から無くなるまで待つ。
export async function expectNoPendingOps(page: Page, roundId: string) {
  await expect.poll(async () => (await roundOps(page, roundId)).length).toBe(0);
}

// ラウンドの操作のうち、端末の列で確定済みのものと未送信のものが、指定した件数になるまで待つ。
export async function expectOpCounts(
  page: Page,
  roundId: string,
  expected: { acked: number; unsent: number },
) {
  await expect
    .poll(async () => {
      const ops = await roundOps(page, roundId);
      const unsent = ops.filter(
        (op) => op.confirmedFields === undefined,
      ).length;
      return { acked: ops.length - unsent, unsent };
    })
    .toEqual(expected);
}

// 端末に保存されたラウンドのベースが、指定したラウンドの名前になるまで待つ。
export async function expectStoredRoundName(
  page: Page,
  roundId: string,
  name: string,
) {
  await expect
    .poll(
      async () =>
        (await storedBase(page, roundId))?.tables.round.config.name ?? null,
    )
    .toBe(name);
}

// 端末に保存されたラウンドのベースの、所有者の利用者IDごとの射手の番号を返す。
export async function storedBaseSummary(page: Page, roundId: string) {
  const base = await storedBase(page, roundId);
  if (!base) return null;
  return {
    ownerNumbers: Object.fromEntries(
      base.tables.owners.map((o) => [o.user_id, o.shooter_number]),
    ),
  };
}
