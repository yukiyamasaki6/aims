import { expect, type Page } from "@playwright/test";
import { TARGET_FACE_SELECT } from "@/features/rounds/infrastructure/reference-query-constants";
import { getSharedEmail, SHARED_PASSWORD, waitForHydration } from "./auth";
import { createRound } from "./rounds";
import { goOffline, waitForServiceWorkerControl } from "./service-worker";

// 取得のselectが`/`を含みglobの`*`に合わないため、正規表現で指定する。
export const TARGET_FACES_REST = /\/rest\/v1\/target_faces\?/;

// 保存済みの的に必ず含まれる公式の的(アウトドア・122cmの1〜10点)。
const OFFICIAL_FACE_ID = "a1000000-0000-0000-0000-000000000001";

// 文書を読み込むたびに、端末に保存された的の一覧を消す。
// 共有ユーザーの認証状態には、準備のときに保存された的が含まれる。
async function forgetTargetFacesOnDevice(page: Page) {
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("aims:reference:target-faces:")) {
        localStorage.removeItem(key);
      }
    }
  });
}

// 的の一覧を端末に保存されていない状態にし、取得もできなくする。
// 的は、ラウンド詳細の取得と、サインインしている間の一括の取得で保存されるため、どの画面を開いても保存される。
export async function blockTargetFacesOnDevice(page: Page) {
  await forgetTargetFacesOnDevice(page);
  // Service Workerが制御する文書の通信も止めるため、contextで止める。
  await page
    .context()
    .route(TARGET_FACES_REST, (route) => route.abort("failed"));
}

// オンラインでラウンド詳細を開き、的の一覧を端末に保存させる(的は一括の取得で保存される)。
export async function saveTargetFacesOnDevice(page: Page) {
  const roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "的の保存",
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
  await expect(page.getByTestId("distance-summary-1")).toBeVisible();
  await expectRoundBasesFetched(page);
  // 登録の途中で次の画面へ移ると新しいSWが待機のまま残ることがあるため、制御が始まるまで待つ。
  await waitForServiceWorkerControl(page);
}

// 現在の形の的の一覧が端末(localStorage)に保存されたか。取得のselectが同じで、全ての的が配置を持ち、公式の的を含む。
// キーがあるだけの保存は、読めない形の場合があるため、保存の完了にしない。
function targetFacesSaved(page: Page): Promise<boolean> {
  return page.evaluate(
    ({ shape, faceId }) =>
      Object.entries(localStorage).some(([key, value]) => {
        if (!key.startsWith("aims:reference:target-faces:")) return false;
        const stored = JSON.parse(value) as {
          shape: string;
          data: { id: string; placement?: string }[];
        };
        return (
          stored.shape === shape &&
          stored.data.every((face) => face.placement !== undefined) &&
          stored.data.some((face) => face.id === faceId)
        );
      }),
    { shape: TARGET_FACE_SELECT, faceId: OFFICIAL_FACE_ID },
  );
}

// 渡したラウンドのうち、ベースが端末の保存(IndexedDBの`aims-sync`の`bases`)にないもののID。ベースの保存のキーは[利用者, 列のID]。
// 読み取りは呼ぶたびにDBを開いてトランザクションを作り、アプリの保存の間に挟まって保存を遅らせるため、複数のラウンドは1回の読み取りで確かめる。
function roundIdsWithoutBase(
  page: Page,
  roundIds: readonly string[],
): Promise<string[]> {
  return page.evaluate(
    (ids) =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("aims-sync");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("bases")) {
            db.close();
            resolve(ids);
            return;
          }
          const request = db
            .transaction("bases", "readonly")
            .objectStore("bases")
            .getAllKeys();
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            const saved = new Set(
              request.result.map((key) => Array.isArray(key) && key[1]),
            );
            resolve(ids.filter((id) => !saved.has(`round:${id}`)));
          };
        };
      }),
    [...roundIds],
  );
}

// 端末への取得の完了は、端末の保存への書き込みで確かめる。的の一覧が保存されるまで待ち、roundIdsを渡したときは、その全てのラウンドのベースが保存されるまで待つ。
// 的の一覧は`/rounds/new`の取得でも保存されるため、ラウンドのベースに頼るテストはroundIdsを渡す。
// timeoutは、ベースの保存を待つ上限(既定はexpectの既定)。
export async function expectRoundBasesFetched(
  page: Page,
  {
    roundIds = [],
    timeout,
  }: { roundIds?: readonly string[]; timeout?: number } = {},
) {
  await expect.poll(() => targetFacesSaved(page)).toBe(true);
  if (roundIds.length > 0) {
    await expect
      .poll(() => roundIdsWithoutBase(page, roundIds), { timeout })
      .toEqual([]);
  }
}

// オンラインで/rounds/newを開いてプリセットを端末に保存させ、オフラインにする。
// 的の一覧は一括の取得で保存されるため、その完了を待ってからオフラインにする(的の一覧の取得を止めるテストは待たない)。
export async function openNewRoundThenGoOffline(
  page: Page,
  { waitForTargetFaces = true }: { waitForTargetFaces?: boolean } = {},
) {
  await page.goto("/rounds/new");
  await waitForHydration(page);
  await expect(page.getByTestId("round-preset-button").first()).toBeVisible();
  await waitForServiceWorkerControl(page);
  if (waitForTargetFaces) await expectRoundBasesFetched(page);
  await goOffline(page.context());
}

// オフラインの/rounds/newでラウンドを開始し、作成が未確定のラウンド詳細を開く。
export async function startRoundOffline(page: Page, presetName?: string) {
  if (presetName) {
    await page
      .getByTestId("round-preset-button")
      .filter({ hasText: presetName })
      .click();
  }
  await page.getByTestId("round-start-button").click();
  await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
  await waitForHydration(page);
}
