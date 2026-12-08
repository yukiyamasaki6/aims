import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  getSharedEmail,
  SHARED_AUTH_STATE_PATH,
  SHARED_PASSWORD,
  waitForHydration,
} from "../helpers/auth";
import { createPreset } from "../helpers/presets";
import { chooseOption } from "../helpers/round-name";
import { createRound } from "../helpers/rounds";
import { cell, expectCells } from "../helpers/score-cells";
import {
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";

const roundsText = translatorFor("rounds");

test.use({ storageState: SHARED_AUTH_STATE_PATH });

const PRESETS_TABLE = "**/rest/v1/preset_rounds*";

// 共有ユーザーの個人プリセットは全テストで共有されるため、プリセット名は
// テストごとに一意にする。
let sequence = 0;
function uniqueName(label: string): string {
  sequence++;
  return `${label}-${Date.now()}-${sequence}`;
}

async function openRound(
  page: Page,
  input: {
    name?: string;
    format?: string;
    distances?: { distance: number; totalEnds: number; arrowsPerEnd: number }[];
  } = {},
) {
  const roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: input.name ?? "",
    roundDate: "2026-08-24",
    format: input.format ?? "outdoor",
    bowType: "recurve",
    distances: input.distances ?? [
      { distance: 30, totalEnds: 6, arrowsPerEnd: 6 },
    ],
  });
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
}

async function openNewRound(page: Page) {
  await page.goto("/rounds/new");
  await waitForHydration(page);
}

async function openNewRoundWithPreset(page: Page, name: string) {
  await createPreset({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name,
    distances: [{ distance: 30, totalEnds: 6, arrowsPerEnd: 6 }],
  });
  await openNewRound(page);
}

function presetButton(page: Page, name: string) {
  return page.getByTestId("round-preset-button").filter({ hasText: name });
}

function presetRow(page: Page, name: string) {
  return presetButton(page, name).locator("..");
}

// 保留した応答を後から解放できるリクエストのゲート。
function createGate() {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test("表示中の構成を名前を付けて保存すると、パネルが閉じ、ラウンドの開始画面の個人プリセットに同じ構成で表示される", async ({
  page,
}) => {
  // 保存パネルを開き、名前を付けて保存する。
  const name = uniqueName("保存実行");
  await openRound(page);
  await page.getByTestId("save-as-preset-trigger").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeVisible();
  await page.getByTestId("save-as-preset-name").fill(name);
  await page.getByTestId("save-as-preset-confirm").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeHidden();

  // ラウンドの開始画面で保存したプリセットを選び、同じ構成を確かめる。
  await openNewRound(page);
  await presetButton(page, name).click();
  // 名前ボタンとメニューの行だけを囲むラッパーが親のため、選択時に展開される
  // 距離構成（兄弟要素）まで含めるには2階層上がる。
  const card = presetButton(page, name).locator("../..");
  await expect(card).toContainText("30m");
  await expect(card).toContainText(
    roundsText("distanceEnds", { arrowsPerEnd: "6", totalEnds: "6" }),
  );
});

test("保存パネルを開いたまま、空のマスを1回押してテンキーで点数を押すと、パネルが閉じてそのマスに点数が記録される", async ({
  page,
}) => {
  // 保存パネルを開く。
  await openRound(page);
  await page.getByTestId("save-as-preset-trigger").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeVisible();

  // パネルを閉じる操作を挟まず、2エンド目の最初のマスを押して点数を押すと、パネルが閉じてそのマスに記録される。
  // パネルはヘッダーの右端の下に開くため、覆われない左端のマスを押す。
  await cell(page, 1, 2, 1).click();
  await page.getByTestId("score-button-9").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeHidden();
  await expectCells(page, 1, 2, ["9", null]);
});

test("距離を編集した直後に保存すると、サーバーへの反映を待たずに、編集後の構成で保存される", async ({
  page,
}) => {
  // 距離を編集し、サーバーへの反映を止めたまま画面に出るのを待つ。
  // 未反映の状態は、UIで編集し、update_distanceの応答を保留して作る。
  const name = uniqueName("直後保存");
  await openRound(page, {
    format: "field",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  const distanceUpdate = createGate();
  await page.route("**/rest/v1/rpc/update_distance", async (route) => {
    await distanceUpdate.promise;
    await route.continue();
  });
  await page.getByTestId("distance-config-toggle-1").click();
  await chooseOption(
    page,
    "distance-config-marked-1",
    roundsText("distanceUnmarked"),
  );
  await page.getByTestId("distance-config-save-1").click();
  // 編集は端末への保存の後に画面へ出る。前提の「画面に表示中の編集後」を作るため、表示を待ってから保存する。
  await expect(page.getByTestId("distance-summary-1")).toContainText(
    "Unmarked",
  );

  // 保存パネルで名前を付けて保存する。
  await page.getByTestId("save-as-preset-trigger").click();
  await page.getByTestId("save-as-preset-name").fill(name);
  await page.getByTestId("save-as-preset-confirm").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeHidden();

  // 反映を再開し、ラウンドの開始画面で編集後の構成を確かめる。
  distanceUpdate.release();
  await openNewRound(page);
  await presetButton(page, name).click();
  await expect(presetButton(page, name).locator("../..")).toContainText(
    "Unmarked",
  );
});

test("保存の応答を待つ間は、パネルを開き直しても保存を押せず、保存が失敗するとその名前でパネルが開いて失敗が表示される", async ({
  page,
}) => {
  // 保存の要求を保留し、解いたら通信の失敗にする。
  const name = uniqueName("保存中");
  await openRound(page);
  const response = createGate();
  await page.route("**/rest/v1/rpc/save_round_as_preset", async (route) => {
    await response.promise;
    await route.abort("failed");
  });
  await page.getByTestId("save-as-preset-trigger").click();
  await page.getByTestId("save-as-preset-name").fill(name);
  await page.getByTestId("save-as-preset-confirm").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeHidden();

  // 保存の間に開き直すと、保存を押せない。
  await page.getByTestId("save-as-preset-trigger").click();
  await expect(page.getByTestId("save-as-preset-confirm")).toBeDisabled();

  // 失敗すると、その保存の名前と失敗が表示され、もう一度保存できる。
  response.release();
  await expect(
    page.getByText(roundsText("presetSaveFailure.saveFailed")),
  ).toBeVisible();
  await expect(page.getByTestId("save-as-preset-name")).toHaveValue(name);
  await expect(page.getByTestId("save-as-preset-confirm")).toBeEnabled();
});

test("距離が1つもないラウンドでは、保存パネルを開くと理由が表示され、保存ボタンを押せず、保存の要求が出ない", async ({
  page,
}) => {
  // 距離のないラウンドを開き、保存の要求を数える。
  await openRound(page, { distances: [] });
  let saveRequests = 0;
  await page.route("**/rest/v1/rpc/save_round_as_preset", (route) => {
    saveRequests += 1;
    return route.continue();
  });

  // 距離がないラウンドはラウンド編集ダイアログが展開済みのため、閉じてから保存パネルを開く。
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByTestId("save-as-preset-trigger").click();

  await expect(
    page.getByText(roundsText("presetSaveFailure.noDistances")),
  ).toBeVisible();
  await expect(page.getByTestId("save-as-preset-confirm")).toBeDisabled();
  await page.getByTestId("save-as-preset-confirm").click({ force: true });
  expect(saveRequests).toBe(0);
});

test("保存したプリセットは、その後オフラインで開いたラウンドの開始画面の個人プリセットに表示される", async ({
  page,
}) => {
  // 保存パネルで名前を付けて保存し、端末に保存されるのを待つ。
  const name = uniqueName("オフライン");
  await openRound(page);
  await page.getByTestId("save-as-preset-trigger").click();
  await page.getByTestId("save-as-preset-name").fill(name);
  await page.getByTestId("save-as-preset-confirm").click();
  await expect(page.getByTestId("save-as-preset-name")).toBeHidden();
  // 保存の成功後の背景の再取得が端末の保存済みを更新するまで待つ。
  await page.waitForFunction((presetName) => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key?.startsWith("aims:reference:presets:") &&
        localStorage.getItem(key)?.includes(presetName)
      ) {
        return true;
      }
    }
    return false;
  }, name);

  // オフラインでラウンドの開始画面を開き、保存したプリセットを確かめる。
  await waitForServiceWorkerControl(page);
  await goOffline(page.context());
  await page.goto("/rounds/new");
  await expect(presetButton(page, name)).toBeVisible();
});

test("個人プリセットのメニューを開いたまま別の個人プリセットを1回押して開始すると、押したプリセットの構成のラウンドが表示される", async ({
  page,
}) => {
  const first = uniqueName("メニュー外A");
  const second = uniqueName("メニュー外B");
  await createPreset({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: first,
    distances: [{ distance: 50, totalEnds: 6, arrowsPerEnd: 6 }],
  });
  await openNewRoundWithPreset(page, second);
  await expect(presetButton(page, first)).toBeVisible();
  await expect(presetButton(page, second)).toBeVisible();
  // メニューはトリガーの下に開くため、並びの後ろの行のメニューを開き、前の行を押す(押す行が覆われない)。
  const names = await page.getByTestId("round-preset-button").allInnerTexts();
  const firstIndex = names.findIndex((text) => text.includes(first));
  const secondIndex = names.findIndex((text) => text.includes(second));
  const [upper, lower] =
    firstIndex < secondIndex ? [first, second] : [second, first];
  const upperDistance = upper === first ? "50m" : "30m";

  // 後ろの行のメニューを開く。
  await presetRow(page, lower).getByTestId("round-preset-menu-trigger").click();
  await expect(page.getByTestId("round-preset-delete")).toBeVisible();

  // メニューを閉じる操作を挟まず前の行のプリセットを押すと、そのプリセットが選ばれる。
  await presetButton(page, upper).click();
  await expect(presetButton(page, upper)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("round-start-button")).toHaveText(
    roundsText("startWithPreset", { name: upper }),
  );

  // 開始すると、押したプリセットの構成のラウンドが表示される。
  await page.getByTestId("round-start-button").click();
  await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
  await expect(page.getByTestId("distance-summary-1")).toContainText(
    upperDistance,
  );
});

test("メニューから削除して確認すると、プリセットが一覧から消え、再読み込みしても現れない", async ({
  page,
}) => {
  // メニューを開き、削除の項目を確かめる。
  const name = uniqueName("削除実行");
  await openNewRoundWithPreset(page, name);
  let deleteCount = 0;
  await page.route(PRESETS_TABLE, async (route) => {
    if (route.request().method() === "DELETE") deleteCount++;
    await route.continue();
  });
  await presetRow(page, name).getByTestId("round-preset-menu-trigger").click();
  await expect(page.getByTestId("round-preset-delete")).toBeVisible();

  // 削除を選び、メニューが閉じて確認ダイアログが開くことを確かめる。
  await page.getByTestId("round-preset-delete").click();
  await expect(page.getByTestId("round-preset-delete")).toBeHidden();
  await expect(
    page.getByText(roundsText("presetDeleteConfirm", { name })),
  ).toBeVisible();

  // 確認して削除し、再読み込みしても現れないことを確かめる。
  await page.getByTestId("confirm-dialog-confirm").click();
  await expect.poll(() => deleteCount).toBe(1);
  await expect(page.getByTestId("confirm-dialog-confirm")).toBeHidden();
  await expect(presetRow(page, name)).toBeHidden();
  await page.reload();
  await waitForHydration(page);
  await expect(presetRow(page, name)).toBeHidden();
});
