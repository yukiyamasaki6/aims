import { expect, type Page } from "@playwright/test";

// 端末の操作の列(IndexedDBの`aims-sync`の`ops`)に残る、ラウンドの操作。
async function roundOps(
  page: Page,
  roundId: string,
): Promise<{ ackedRevision?: number }[]> {
  return page.evaluate(
    (streamId) =>
      new Promise<{ ackedRevision?: number }[]>((resolve, reject) => {
        const open = indexedDB.open("aims-sync");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db
            .transaction("ops", "readonly")
            .objectStore("ops")
            .index("by-stream")
            .getAll(streamId);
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
    `round:${roundId}`,
  );
}

// ラウンドの全ての操作に、端末の列で送信の確定が保存されるまで待つ。画面を読み込み直す前に、再送が残らないことを確かめる。
export async function expectNoUnackedOps(page: Page, roundId: string) {
  await expect
    .poll(async () => {
      const ops = await roundOps(page, roundId);
      return ops.filter((op) => op.ackedRevision === undefined).length;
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
      const unsent = ops.filter((op) => op.ackedRevision === undefined).length;
      return { acked: ops.length - unsent, unsent };
    })
    .toEqual(expected);
}

// 端末に保存されたラウンドのベースが、指定したラウンドのrevisionになるまで待つ。
export async function expectStoredRoundRevision(
  page: Page,
  roundId: string,
  revision: number,
) {
  await expect
    .poll(() =>
      page.evaluate(
        (streamId) =>
          new Promise<number | null>((resolve, reject) => {
            const open = indexedDB.open("aims-sync");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const request = db
                .transaction("bases", "readonly")
                .objectStore("bases")
                .getAll();
              request.onerror = () => {
                db.close();
                reject(request.error);
              };
              request.onsuccess = () => {
                db.close();
                const rows: {
                  streamId: string;
                  base?: { revisions: { round: number } };
                }[] = request.result;
                const row = rows.find((item) => item.streamId === streamId);
                resolve(row?.base?.revisions.round ?? null);
              };
            };
          }),
        `round:${roundId}`,
      ),
    )
    .toBe(revision);
}

// 端末に保存されたラウンドのベースの、所有者の利用者IDごとの射手の番号と、矢のマスごとのrevisionを返す。
export function storedBaseSummary(page: Page, roundId: string) {
  return page.evaluate(
    (streamId) =>
      new Promise<{
        ownerNumbers: Record<string, number | null>;
        shotRevisions: number[];
      } | null>((resolve, reject) => {
        const open = indexedDB.open("aims-sync");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db
            .transaction("bases", "readonly")
            .objectStore("bases")
            .getAll();
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            const rows: {
              streamId: string;
              base?: {
                tables: {
                  owners: {
                    user_id: string;
                    shooter_number: number | null;
                  }[];
                };
                revisions: { shots: Record<string, number> };
              };
            }[] = request.result;
            const base = rows.find((item) => item.streamId === streamId)?.base;
            resolve(
              base
                ? {
                    ownerNumbers: Object.fromEntries(
                      base.tables.owners.map((o) => [
                        o.user_id,
                        o.shooter_number,
                      ]),
                    ),
                    shotRevisions: Object.values(base.revisions.shots),
                  }
                : null,
            );
          };
        };
      }),
    `round:${roundId}`,
  );
}
