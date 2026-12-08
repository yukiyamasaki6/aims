import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { targetFaceDescription } from "@/features/rounds/ui/target-face-label-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "./fixtures";
import {
  createConfirmedUser,
  getSharedEmail,
  injectStoredSession,
  SHARED_AUTH_STATE_PATH,
  SHARED_PASSWORD,
  signOutFromSettings,
  signUpAndSignIn,
  waitForHydration,
} from "./helpers/auth";
import { expectKeypadSettled } from "./helpers/keypad";
import { expectNoPendingOps } from "./helpers/op-log";
import {
  forwardAs,
  getRoundRow,
  openOtherDevice,
  savedRoundCount,
  updateRound,
} from "./helpers/other-device";
import { createPreset } from "./helpers/presets";
import {
  expectRoundBasesFetched,
  openNewRoundThenGoOffline,
  saveTargetFacesOnDevice,
  startRoundOffline,
} from "./helpers/reference-data";
import { addRound, signInFreshUser } from "./helpers/round-fixtures";
import { chooseOption, editRoundName, roundName } from "./helpers/round-name";
import { createRound, signInAsTestUser } from "./helpers/rounds";
import { cell, expectCells, expectPointedCell } from "./helpers/score-cells";
import {
  comeBackOnline,
  goOffline,
  waitForServiceWorkerControl,
} from "./helpers/service-worker";
import { mockTurnstile } from "./helpers/turnstile";

const roundsText = translatorFor("rounds");

test.use({ storageState: SHARED_AUTH_STATE_PATH });

type RoundInput = Omit<Parameters<typeof createRound>[0], "email" | "password">;

async function reloadAfter(page: Page, response: Promise<unknown>) {
  await response;
  await page.reload();
  await waitForHydration(page);
}

const PRESET_ROUNDS_REST = "**/rest/v1/preset_rounds?*";

test.describe("ラウンドを始める", () => {
  async function openNewRound(page: Page) {
    await page.goto("/rounds/new");
    await waitForHydration(page);
  }

  function presetButton(page: Page, name: string) {
    return page.getByTestId("round-preset-button").filter({ hasText: name });
  }

  // 名前ボタンとメニューを囲む行の親が、選択時に展開される距離構成まで含むカード。
  function presetCard(page: Page, name: string) {
    return presetButton(page, name).locator("../..");
  }

  // 共有ユーザーの個人プリセットは全テストで共有されるため、名前はテストごとに一意にする。
  let sequence = 0;
  function uniqueName(label: string): string {
    sequence++;
    return `${label}-${Date.now()}-${sequence}`;
  }

  test("個人プリセットと公式プリセットの一覧から公式プリセットを選んで開始すると、その距離構成のラウンドが表示される", async ({
    page,
  }) => {
    // 一覧から公式プリセットを選び、距離構成を展開する。
    await openNewRound(page);
    await expect(
      page.getByText(roundsText("presetPersonal"), { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(roundsText("presetGlobal"), { exact: true }),
    ).toBeVisible();
    await presetButton(page, "WA 1440").click();
    await expect(presetButton(page, "WA 1440")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("round-start-button")).toHaveText(
      roundsText("startWithPreset", { name: "WA 1440" }),
    );
    const card = presetCard(page, "WA 1440");
    await expect(card).toContainText("90m");
    // 距離ごとの的の中心の拡大図(得点の文字を持つ図)。
    await expect(card.locator("svg:has(text)")).toHaveCount(4);

    // 選んだプリセットで開始し、ラウンドの画面へ進む。
    await page.getByTestId("round-start-button").click();
    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
    await expect(page.getByTestId("distance-summary-1")).toContainText("90m");
    await expect(page.getByTestId("distance-summary-2")).toContainText("70m");
    await expect(page.getByTestId("distance-summary-3")).toContainText("50m");
    await expect(page.getByTestId("distance-summary-4")).toContainText("30m");
  });

  test("プリセットを選ばずに開始すると、距離のないラウンドが表示され、サーバーに保存される", async ({
    page,
  }) => {
    await openNewRound(page);

    await page.getByTestId("round-start-button").click();

    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
    await expect(page.getByTestId("round-summary")).toContainText(
      roundsText("roundTotal", { total: "0" }),
    );
    await expect(page.getByTestId("distance-summary-1")).toHaveCount(0);
    const id = page.url().split("/").pop() as string;
    const { supabase } = await signInAsTestUser(
      getSharedEmail(),
      SHARED_PASSWORD,
    );
    await expect
      .poll(() => savedRoundCount(supabase, id), { timeout: 15_000 })
      .toBe(1);
  });

  test("「一覧へ戻る」リンクを押すと、ラウンド一覧へ移動する", async ({
    page,
  }) => {
    await openNewRound(page);

    await page.getByRole("link", { name: roundsText("back") }).click();

    await expect(page).toHaveURL(/\/rounds$/);
  });

  test("的の一覧を端末に保存済みなら、オフラインでも開始して、ラウンドが表示される", async ({
    page,
  }) => {
    await saveTargetFacesOnDevice(page);
    await openNewRound(page);
    await waitForServiceWorkerControl(page);
    await goOffline(page.context());

    await page.getByTestId("round-start-button").click();

    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
    await waitForHydration(page);
    await expect(page.getByTestId("round-summary")).toContainText(
      roundsText("roundTotal", { total: "0" }),
    );
  });

  test("別のユーザーでサインインし直した後のオフラインでは、前のユーザーの個人プリセットが表示されない", async ({
    browser,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("Missing application URL in e2e test.");
    // ユーザーAで開いて個人プリセットを端末に保存させ、サインアウトしてサインイン画面へ進む。
    const userA = {
      email: `e2e-start-user-a-${randomUUID()}@example.com`,
      password: "password-e2e-a",
    };
    const userB = {
      email: `e2e-start-user-b-${randomUUID()}@example.com`,
      password: "password-e2e-b",
    };
    const name = uniqueName("ユーザーA");
    await createConfirmedUser(userA);
    await createPreset({
      ...userA,
      name,
      distances: [{ distance: 30, totalEnds: 6, arrowsPerEnd: 6 }],
    });
    const context = await browser.newContext({ storageState: undefined });
    const page = await context.newPage();
    await mockTurnstile(page);
    // ユーザーAは、プリセットの準備で確認済みのセッションを渡す(画面のサインインは同じ宛先の送信間隔を待つため)。
    await injectStoredSession(context, baseURL, userA.email);
    await page.goto("/rounds");
    await waitForHydration(page);
    await openNewRound(page);
    await expect(presetButton(page, name)).toBeVisible();
    await page.goto("/rounds");
    await signOutFromSettings(page);

    // ユーザーBでサインインし、ラウンド一覧へ進む。
    await signUpAndSignIn(page, userB);
    await expect(page).toHaveURL(/\/rounds/);

    // ユーザーBで一度開いてから、オフラインで開き直す。
    await openNewRound(page);
    await expect(presetButton(page, "WA 1440")).toBeVisible();
    await waitForServiceWorkerControl(page);
    await goOffline(context);
    await page.goto("/rounds/new");
    await expect(page.getByTestId("round-start-button")).toBeVisible();
    await expect(presetButton(page, name)).toHaveCount(0);
    await context.close();
  });

  test("サインインが切れた後に開始すると、サインインが必要なエラーが表示され、ラウンドの画面へ進まない", async ({
    page,
  }) => {
    await openNewRound(page);
    // 取得の完了を待ち、サインイン切れが開始ボタンの操作だけに影響する状態にする。
    await expect(presetButton(page, "WA 1440")).toBeVisible();
    await page.context().clearCookies();

    await page.getByTestId("round-start-button").click();

    await expect(
      page.getByText(roundsText("roundStartUnauthenticated")),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/rounds\/new$/);
  });

  test("プリセットを取得できない(通信できない)ときも、「読み込みに失敗しました。」と再試行が表示され、プリセット無しで開始できる", async ({
    page,
  }) => {
    await page.route(PRESET_ROUNDS_REST, (route) => route.abort("failed"));

    await openNewRound(page);

    await expect(
      page.getByRole("link", { name: roundsText("back") }),
    ).toBeVisible();
    await expect(page.getByTestId("round-start-button")).toBeVisible();
    await expect(
      page.getByText(roundsText("fetchFailure.failed")),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: roundsText("fetchRetry") }),
    ).toBeVisible();
    await page.getByTestId("round-start-button").click();
    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
  });
});

test.describe("入力中のラウンドを続ける(ホーム)", () => {
  // 距離ごとの小計の一覧の距離の表記。
  function distanceText(distance: number) {
    return roundsText("historyDistanceMarked", { distance: String(distance) });
  }

  test("ホームの右下のラウンドの開始ボタンを押すと、ラウンドの開始画面へ移動する", async ({
    page,
  }) => {
    await page.goto("/rounds");

    await page.getByTestId("new-round-fab").click();

    await expect(page).toHaveURL(/\/rounds\/new/);
  });

  test("入力中のラウンドのカードを押すと、そのラウンドの詳細画面へ移動する", async ({
    page,
  }) => {
    const name = `ラウンドカードテスト-${Date.now()}`;
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name,
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    });
    await page.goto("/rounds");

    await page.getByRole("link", { name: new RegExp(name) }).click();

    await expect(page).toHaveURL(`/rounds/${roundId}`);
  });

  // 入力中のラウンドの有無で表示が変わるため、以降のテストは使い捨てのユーザーで前提を作る。
  test.describe("使い捨てのユーザー", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("オンラインでホームを表示した後にオフラインで開き直しても、入力中のラウンドが合計点つきで表示され、そのカードからラウンド詳細を開ける", async ({
      page,
    }) => {
      const credentials = await signInFreshUser(page, "e2e-home");
      const name = `入力中-${Date.now()}`;
      // 距離ごとの小計(9、4)が合計点(13)と違う値になるよう、2距離に矢を置く。
      const roundId = await addRound(credentials, name, "2026-03-01", {
        distances: [
          { distance: 70, totalEnds: 6, arrowsPerEnd: 6 },
          { distance: 50, totalEnds: 6, arrowsPerEnd: 6 },
        ],
        shots: [
          { scoreStr: "9", scoreInt: 9, distanceIndex: 0 },
          { scoreStr: "4", scoreInt: 4, distanceIndex: 1 },
        ],
      });
      await page.goto("/rounds");
      const card = page.getByRole("link", { name: new RegExp(name) });
      const totals = new RegExp(`${distanceText(70)}${distanceText(50)}9413$`);
      await expect(card).toBeVisible();
      // サインイン直後の画面の取得がラウンドの作成と矢の記録の間に読むと、矢の無い内容が端末に残る。
      // この画面の取得が反映される前にオフラインにしないよう、合計点を待つ。
      await expect(card).toContainText(totals);
      await waitForServiceWorkerControl(page);
      await goOffline(page.context());
      await page.goto("/rounds");

      await expect(card).toContainText("2026/03/01");
      await expect(card).toContainText(roundsText("formatOption.outdoor"));
      await expect(card).toContainText(roundsText("bowTypeOption.recurve"));
      await expect(card).toContainText(totals);
      await expect(page.getByText(roundsText("fetchOffline"))).toHaveCount(0);

      // 入力中のラウンドのカードを押し、オフラインのままラウンド詳細を開く。
      await card.click();
      await expect(page).toHaveURL(`/rounds/${roundId}`);
    });

    test("端末に別のユーザーの入力中のラウンドがあるとき、別のユーザーでサインインしてオフラインでホームを開くと、そのラウンドは表示されない", async ({
      page,
    }) => {
      // ユーザーAでホームを開き、入力中のラウンドを端末に保持させる。
      const credentials = await signInFreshUser(page, "e2e-home");
      const name = `別ユーザー-${Date.now()}`;
      await addRound(credentials, name, "2026-03-01");
      await page.goto("/rounds");
      await expect(page.getByText(name)).toBeVisible();

      // サインアウトして、サインイン画面へ移る。
      await signOutFromSettings(page);

      // ユーザーBでサインインし、オフラインでホームを開く。
      await signInFreshUser(page, "e2e-home");
      await waitForServiceWorkerControl(page);
      await goOffline(page.context());
      await page.goto("/rounds");
      await expect(page.getByText(roundsText("homeEmpty"))).toBeVisible();
      await expect(page.getByText(name)).toHaveCount(0);
    });
  });
});

// インドア・40cmの1〜10点の単一の的と、その選択中のボタンの名前。
const INDOOR_40CM_TARGET_FACE_ID = "a1000000-0000-0000-0000-000000000007";
const INDOOR_40CM_TARGET_FACE_DESCRIPTION = targetFaceDescription({
  format: "indoor",
  size: 40,
  bowTypes: ["recurve", "barebow"],
  minScore: 1,
  maxScore: 10,
  hasX: false,
  tenRadius: 2,
  placement: "single",
});

const INDOOR_40CM_TRIGGER_NAME = roundsText("targetFaceTrigger", {
  name: INDOOR_40CM_TARGET_FACE_DESCRIPTION,
});

const UPDATE_ROUND_RPC = "**/rest/v1/rpc/update_round";
const CREATE_DISTANCE_RPC = "**/rest/v1/rpc/create_distance";
const UPDATE_DISTANCE_RPC = "**/rest/v1/rpc/update_distance";
const DISABLE_DISTANCE_RPC = "**/rest/v1/rpc/disable_distance";

test.describe("形を決める・直す", () => {
  // 既定は、距離が1件（18m・12エンド・3本）のアウトドア・リカーブのラウンド。
  async function openRound(page: Page, overrides: Partial<RoundInput> = {}) {
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name: "設定テスト",
      roundDate: "2026-08-24",
      format: "outdoor",
      bowType: "recurve",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
      ...overrides,
    });
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    return roundId;
  }

  test("ラウンドの設定を変えて保存すると、すぐに反映されて閉じ、再読み込みしても保たれる", async ({
    page,
  }) => {
    // 設定を変えて保存し、すぐに反映されて閉じることを確かめる。
    await openRound(page);
    await page.getByTestId("round-config-summary").click();
    await page.getByTestId("round-config-date").fill("2026-08-25");
    await chooseOption(
      page,
      "round-config-format",
      roundsText("formatOption.indoor"),
    );
    await chooseOption(
      page,
      "round-config-bow-type",
      roundsText("bowTypeOption.compound"),
    );
    const sent = page.waitForResponse(UPDATE_ROUND_RPC);
    await page.getByTestId("round-config-save").click();
    const summary = page.getByTestId("round-config-summary");
    const expected = "2026-08-25 / インドア / コンパウンド";
    await expect(summary).toHaveText(expected);
    await expect(page.getByTestId("round-config-save")).toBeHidden();

    // 再読み込みして、変えた内容が残ることを確かめる。
    await reloadAfter(page, sent);
    await expect(summary).toHaveText(expected);
  });

  test("ヘッダーのラウンド名を押して入力欄で変え、Enterで確定すると、すぐに反映され、再読み込みしても保たれる", async ({
    page,
  }) => {
    // ヘッダーの名前を押して入力欄に変え、新しい名前をEnterで確定すると、すぐに反映される。
    await openRound(page);
    const sent = page.waitForResponse(UPDATE_ROUND_RPC);
    await editRoundName(page, "ヘッダーで変えた名前");
    await expect(roundName(page)).toContainText("ヘッダーで変えた名前");
    await expect(page.getByTestId("round-name-input")).toBeHidden();

    // 再読み込みして、変えた名前が残ることを確かめる。
    await reloadAfter(page, sent);
    await expect(roundName(page)).toContainText("ヘッダーで変えた名前");
  });

  test("距離があるときに距離を追加すると、最後の距離をコピーした編集ダイアログが開き、再読み込みしても保たれる", async ({
    page,
  }) => {
    // 距離を追加し、最後の距離をコピーした編集ダイアログを確かめる。
    await openRound(page, {
      format: "indoor",
      distances: [
        {
          distance: 50,
          totalEnds: 10,
          arrowsPerEnd: 3,
          targetFaceId: INDOOR_40CM_TARGET_FACE_ID,
        },
      ],
    });
    const sent = page.waitForResponse(CREATE_DISTANCE_RPC);
    await page.getByTestId("add-distance-button").click();
    await expect(page.getByTestId("distance-config-distance-2")).toHaveValue(
      "50",
    );
    await expect(page.getByTestId("distance-config-total-ends-2")).toHaveValue(
      "10",
    );
    await expect(page.getByTestId("distance-config-arrows-2")).toHaveValue("3");
    await expect(
      page.getByTestId("target-face-picker-trigger"),
    ).toHaveAccessibleName(INDOOR_40CM_TRIGGER_NAME);

    // 再読み込みして、変えた内容が残ることを確かめる。
    await reloadAfter(page, sent);
    const added = page.getByTestId("distance-summary-2");
    await expect(added).toContainText("50m");
    await expect(added).toContainText(
      roundsText("distanceEnds", { arrowsPerEnd: "3", totalEnds: "10" }),
    );
  });

  test("距離・的・射数/エンド・エンド数を変えて保存すると、すぐに反映されて閉じ、再読み込みしても保たれる", async ({
    page,
  }) => {
    // 設定を変えて保存し、すぐに反映されて閉じることを確かめる。
    await openRound(page);
    await page.getByTestId("distance-config-toggle-1").click();
    await page.getByTestId("distance-config-distance-1").fill("30");
    await page.getByTestId("distance-config-total-ends-1").fill("6");
    await page.getByTestId("distance-config-arrows-1").fill("6");
    await page.getByTestId("target-face-picker-trigger").click();
    await page.getByTestId("target-face-format-select").click();
    await page
      .getByRole("option", { name: roundsText("formatOption.indoor") })
      .click();
    await page
      .getByRole("button", {
        name: INDOOR_40CM_TARGET_FACE_DESCRIPTION,
        exact: true,
      })
      .click();
    const sent = page.waitForResponse(UPDATE_DISTANCE_RPC);
    await page.getByTestId("distance-config-save-1").click();
    const summary = page.getByTestId("distance-summary-1");
    await expect(summary).toContainText("30m");
    await expect(summary).toContainText(
      roundsText("distanceEnds", { arrowsPerEnd: "6", totalEnds: "6" }),
    );
    await expect(page.getByTestId("distance-config-distance-1")).toBeHidden();

    // 再読み込みして、変えた内容が残ることを確かめる。
    await reloadAfter(page, sent);
    await expect(summary).toContainText("30m");
    await expect(summary).toContainText(
      roundsText("distanceEnds", { arrowsPerEnd: "6", totalEnds: "6" }),
    );
    await page.getByTestId("distance-config-toggle-1").click();
    await expect(
      page.getByTestId("target-face-picker-trigger"),
    ).toHaveAccessibleName(INDOOR_40CM_TRIGGER_NAME);
  });

  test("スコアが記録済みの距離は、記録済みのスコアに収まる総エンド数だけ保存でき、収まらない値は理由が出て保存されない", async ({
    page,
  }) => {
    // エンド3に3本を記録した距離を開き、総エンド数を収まらない値にして保存すると、理由が出て保存されないことを確かめる。
    await openRound(page, {
      shots: [
        {
          distanceIndex: 0,
          endNumber: 3,
          shotNumber: 1,
          scoreStr: "10",
          scoreInt: 10,
        },
        {
          distanceIndex: 0,
          endNumber: 3,
          shotNumber: 2,
          scoreStr: "9",
          scoreInt: 9,
        },
        {
          distanceIndex: 0,
          endNumber: 3,
          shotNumber: 3,
          scoreStr: "8",
          scoreInt: 8,
        },
      ],
    });
    await page.getByTestId("distance-config-toggle-1").click();
    await page.getByTestId("distance-config-total-ends-1").fill("2");
    await page.getByTestId("distance-config-save-1").click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: roundsText("distanceConfigError.shotsUnfit") }),
    ).toBeVisible();
    await expect(page.getByTestId("distance-config-save-1")).toBeVisible();

    // 記録済みの最大のエンドと同じ値にして保存すると、反映されて閉じ、再読み込みしても保たれる。
    await page.getByTestId("distance-config-total-ends-1").fill("3");
    const sent = page.waitForResponse(UPDATE_DISTANCE_RPC);
    await page.getByTestId("distance-config-save-1").click();
    const summary = page.getByTestId("distance-summary-1");
    await expect(summary).toContainText(
      roundsText("distanceEnds", { arrowsPerEnd: "3", totalEnds: "3" }),
    );
    await expect(page.getByTestId("distance-config-save-1")).toBeHidden();
    await reloadAfter(page, sent);
    await expect(summary).toContainText(
      roundsText("distanceEnds", { arrowsPerEnd: "3", totalEnds: "3" }),
    );
    await expect(page.getByTestId("end-row-1-3")).toContainText("10");
  });

  test("距離を追加して削除した後に追加すると、エラーなく追加され、再読み込みしても保たれる", async ({
    page,
  }) => {
    // 距離を追加して削除する。
    await openRound(page);
    const created = page.waitForResponse(CREATE_DISTANCE_RPC);
    await page.getByTestId("add-distance-button").click();
    await created;
    const disabled = page.waitForResponse(DISABLE_DISTANCE_RPC);
    await page.getByTestId("distance-config-delete-2").click();
    await disabled;
    await expect(page.getByTestId("distance-summary-2")).toBeHidden();

    // もう一度追加し、エラーなく追加されることを確かめる。
    const sent = page.waitForResponse(CREATE_DISTANCE_RPC);
    await page.getByTestId("add-distance-button").click();
    expect((await sent).ok()).toBe(true);
    await expect(page.getByTestId("distance-config-distance-2")).toBeVisible();

    // 再読み込みして、追加した距離が残ることを確かめる。
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("distance-summary-2")).toBeVisible();
  });

  test("距離を削除すると一覧から消えて閉じ、再読み込みしても消えたままになる", async ({
    page,
  }) => {
    // 距離を削除し、一覧から消えて閉じることを確かめる。
    await openRound(page, {
      distances: [
        { distance: 18, totalEnds: 12, arrowsPerEnd: 3 },
        { distance: 30, totalEnds: 12, arrowsPerEnd: 3 },
      ],
    });
    await page.getByTestId("distance-config-toggle-2").click();
    const sent = page.waitForResponse(DISABLE_DISTANCE_RPC);
    await page.getByTestId("distance-config-delete-2").click();
    await expect(page.getByTestId("distance-summary-2")).toBeHidden();
    await expect(page.getByTestId("distance-config-delete-2")).toBeHidden();
    await expect(page.getByTestId("distance-summary-1")).toBeVisible();

    // 再読み込みして、消えたままであることを確かめる。
    await reloadAfter(page, sent);
    await expect(page.getByTestId("distance-summary-1")).toBeVisible();
    await expect(page.getByTestId("distance-summary-2")).toBeHidden();
  });
});

const RECORD_SHOTS_RPC = "**/rest/v1/rpc/record_shots";
const CLEAR_SHOTS_RPC = "**/rest/v1/rpc/clear_shots";

test.describe("点数を付ける・直す", () => {
  // 既定は、1距離・12エンド・3射のラウンド。空のマスがあれば、最初の空のマスを指してテンキーを展開した状態で開く。
  async function openRound(
    page: Page,
    overrides: Partial<RoundInput> = {},
    viewport?: { width: number; height: number },
  ) {
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name: "スコア入力テスト",
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
      ...overrides,
    });
    if (viewport) {
      await page.setViewportSize(viewport);
    }
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    return roundId;
  }

  // 点数ボタンをクリックし、記録の送信が完了するまで待つ。
  async function recordScore(page: Page, key: string) {
    const sent = page.waitForResponse(RECORD_SHOTS_RPC);
    await page.getByTestId(`score-button-${key}`).click();
    await sent;
  }

  test("点数を順不同に書くと、書いたマスに記録され、点数の高い順に並び替わらず、再読み込みしても同じマスと小計で表示される", async ({
    page,
  }) => {
    // 6エンド×6射のラウンドで、点数を順不同に書く。
    await openRound(page, {
      distances: [{ distance: 18, totalEnds: 6, arrowsPerEnd: 6 }],
    });
    await expectPointedCell(page, 1, 1, 1);
    for (const key of ["7", "10", "9", "M", "8"]) {
      await page.getByTestId(`score-button-${key}`).click();
    }
    const sent = page.waitForResponse(
      (response) =>
        response.url().endsWith("/rpc/record_shots") &&
        response.ok() &&
        response
          .request()
          .postDataJSON()
          .p_shots.some(
            (shot: { shot_number: number }) => shot.shot_number === 6,
          ),
    );
    await page.getByTestId("score-button-X").click();
    const expected = ["7", "10", "9", "M", "8", "X"];
    await expectCells(page, 1, 1, expected);
    await expect(page.getByTestId("end-subtotal-1-1")).toHaveText("44");

    // 再読み込みして、同じマスと小計が残ることを確かめる。
    const response = await sent;
    expect(response.request().postDataJSON().p_shots).toContainEqual(
      expect.objectContaining({
        end_number: 1,
        shot_number: 6,
        score_str: "X",
        score_int: 10,
      }),
    );
    expect(response.request().postData()).not.toContain("shot_id");
    await reloadAfter(page, sent);
    await expectCells(page, 1, 1, expected);
    await expect(page.getByTestId("end-subtotal-1-1")).toHaveText("44");
  });

  test("飛ばして空けたマスを押して点数を書くと、そのマスに記録され、他のマスは動かず、再読み込みしても同じである", async ({
    page,
  }) => {
    // 先頭のマスに書いた後、2番目を飛ばして3番目のマスへ書く。
    await openRound(page);
    await recordScore(page, "10");
    await cell(page, 1, 1, 3).click();
    await recordScore(page, "8");
    await expectCells(page, 1, 1, ["10", null, "8"]);

    // 空けたマスを押して書く。
    await cell(page, 1, 1, 2).click();
    const sent = page.waitForResponse(RECORD_SHOTS_RPC);
    await page.getByTestId("score-button-9").click();
    await expectCells(page, 1, 1, ["10", "9", "8"]);

    // 再読み込みして、同じマスに表示されることを確かめる。
    await reloadAfter(page, sent);
    await expectCells(page, 1, 1, ["10", "9", "8"]);
  });

  test("記録済みのマスを押して別の点数を書くと、そのマスの点数だけが変わり、再読み込みしても直した点数で表示される", async ({
    page,
  }) => {
    // 2つのマスに記録する。
    await openRound(page);
    await recordScore(page, "10");
    await recordScore(page, "9");

    // 先頭のマスを押して直す。
    await cell(page, 1, 1, 1).click();
    const sent = page.waitForResponse(RECORD_SHOTS_RPC);
    await page.getByTestId("score-button-7").click();
    await expectCells(page, 1, 1, ["7", "9", null]);
    await expectPointedCell(page, 1, 1, 1);

    // 再読み込みして、直した点数が残ることを確かめる。
    await reloadAfter(page, sent);
    await expectCells(page, 1, 1, ["7", "9", null]);
  });

  test("記録済みのマスをクリアすると、そのマスだけが空になり、再読み込みしても空のままになる", async ({
    page,
  }) => {
    // 2つのマスに記録する。
    await openRound(page);
    await recordScore(page, "10");
    await recordScore(page, "9");

    // 先頭のマスを押してクリアする。
    await cell(page, 1, 1, 1).click();
    const sent = page.waitForResponse(CLEAR_SHOTS_RPC);
    await page.getByTestId("score-button-clear").click();
    await expectCells(page, 1, 1, [null, "9", null]);

    // 再読み込みして、そのマスだけが空のままであることを確かめる。
    await reloadAfter(page, sent);
    await expectCells(page, 1, 1, [null, "9", null]);
  });

  test("点数を書いた直後に一つ戻ると、そのマスが空に戻り、再読み込みしても空のままになる", async ({
    page,
  }) => {
    // 点数を書いて記録する。
    // 取り消しの列は画面の状態にだけ持つため、記録は画面の操作で作る。
    await openRound(page);
    await recordScore(page, "X");
    await expectCells(page, 1, 1, ["X", null, null]);

    // 一つ戻って、そのマスを空に戻す。
    const sent = page.waitForResponse(CLEAR_SHOTS_RPC);
    await page.getByTestId("score-button-undo").click();
    await expectCells(page, 1, 1, [null, null, null]);
    await expectPointedCell(page, 1, 1, 1);

    // 再読み込みして、空のままであることを確かめる。
    await reloadAfter(page, sent);
    await expectCells(page, 1, 1, [null, null, null]);
  });

  test("一つ戻った後に一つ進むと、同じマスに同じ点数が戻り、再読み込みしても表示される", async ({
    page,
  }) => {
    // 点数を書いて一つ戻す。
    await openRound(page);
    await recordScore(page, "X");
    const cleared = page.waitForResponse(CLEAR_SHOTS_RPC);
    await page.getByTestId("score-button-undo").click();
    await cleared;
    await expectCells(page, 1, 1, [null, null, null]);

    // 一つ進めて、同じ点数がそのマスに戻る。
    const sent = page.waitForResponse(RECORD_SHOTS_RPC);
    await page.getByTestId("score-button-redo").click();
    await expectCells(page, 1, 1, ["X", null, null]);

    // 再読み込みして、同じ点数が残ることを確かめる。
    await reloadAfter(page, sent);
    await expectCells(page, 1, 1, ["X", null, null]);
  });

  test("途中まで記録した入力中のラウンドを開くと、最初の空のマスが指されてテンキーが展開される", async ({
    page,
  }) => {
    await openRound(page, {
      shots: [
        {
          distanceIndex: 0,
          endNumber: 1,
          shotNumber: 1,
          scoreStr: "10",
          scoreInt: 10,
        },
        {
          distanceIndex: 0,
          endNumber: 1,
          shotNumber: 3,
          scoreStr: "8",
          scoreInt: 8,
        },
      ],
    });

    await expectPointedCell(page, 1, 1, 2);
    await expect(page.getByTestId("score-button-X")).toBeVisible();
  });

  test("完了のラウンドを開くと、どのマスも指されず、テンキーは展開されない", async ({
    page,
  }) => {
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name: "完了のラウンド",
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    });
    const { supabase } = await signInAsTestUser(
      getSharedEmail(),
      SHARED_PASSWORD,
    );
    try {
      await updateRound(supabase, roundId, { status: "completed" });
    } finally {
      await supabase.auth.stopAutoRefresh();
    }
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);

    await expect(cell(page, 1, 1, 1)).toBeVisible();
    await expect(page.locator('[data-ring="cell"]')).toHaveCount(0);
    await expect(page.getByTestId("score-button-X")).toBeHidden();
  });
});

test.describe("完了にする", () => {
  function shot(
    distanceIndex: number,
    endNumber: number,
    shotNumber: number,
    score = "5",
  ) {
    return {
      distanceIndex,
      endNumber,
      shotNumber,
      scoreStr: score,
      scoreInt: Number(score),
    };
  }

  // 全てのマスが埋まる記録を作る。
  function allShots(distanceIndex: number, ends: number, arrows: number) {
    return Array.from({ length: ends * arrows }, (_, i) =>
      shot(distanceIndex, Math.floor(i / arrows) + 1, (i % arrows) + 1),
    );
  }

  // 既定は、1距離・12エンド・3射の入力中のラウンド。
  async function openRound(
    page: Page,
    overrides: Partial<RoundInput> = {},
    options: { completed?: boolean } = {},
  ) {
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name: "完了テスト",
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
      ...overrides,
    });
    if (options.completed) {
      const { supabase } = await signInAsTestUser(
        getSharedEmail(),
        SHARED_PASSWORD,
      );
      await updateRound(supabase, roundId, { status: "completed" });
    }
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    return roundId;
  }

  function completeButton(page: Page) {
    return page.getByTestId("complete-round-button");
  }

  async function reload(page: Page) {
    await page.reload();
    await waitForHydration(page);
  }

  // 保存の観測は、そのケースの準備用セッションで行う。
  let recordClient: ReturnType<typeof signInAsTestUser> | undefined;
  test.beforeEach(() => {
    recordClient = undefined;
  });
  test.afterEach(async () => {
    await (await recordClient)?.supabase.auth.stopAutoRefresh();
  });

  async function roundRow(roundId: string) {
    recordClient ??= signInAsTestUser(getSharedEmail(), SHARED_PASSWORD);
    return getRoundRow((await recordClient).supabase, roundId);
  }

  async function status(roundId: string) {
    return (await roundRow(roundId)).status;
  }

  test("全てのマスが埋まった入力中のラウンドで入力を完了するボタンを押すと、確認なしでラウンド一覧へ移り、ブラウザの戻るで戻っても、再読み込みしても、入力を完了するボタンは表示されない", async ({
    page,
  }) => {
    // 全てのマスが埋まったラウンドで入力を完了するボタンを押し、確認なしでラウンド一覧へ移る。
    const roundId = await openRound(page, { shots: allShots(0, 12, 3) });
    await expect(completeButton(page)).toHaveText(roundsText("completeRound"));
    await completeButton(page).click();
    await expect(page).toHaveURL(/\/rounds$/);

    // ブラウザの戻るで詳細へ戻り、入力を完了するボタンが無いことを確かめる。
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/rounds/${roundId}$`));
    await waitForHydration(page);
    await expect(cell(page, 1, 1, 3)).toHaveText("5");
    await expect(completeButton(page)).toBeHidden();

    // 完了の保存を待って再読み込みし、入力を完了するボタンが表示されないことを確かめる。
    await expect
      .poll(() => status(roundId), { timeout: 15_000 })
      .toBe("completed");
    await reload(page);
    await expect(completeButton(page)).toBeHidden();
  });

  test("完了のラウンドで空のマスを押して点数を記録すると、入力を完了するボタンが再び表示され、再読み込みしても表示される", async ({
    page,
  }) => {
    // 完了のラウンドを開き、空のマスを押して点数を記録し、入力を完了するボタンが再び表示されるのを確かめる。
    const roundId = await openRound(page, {}, { completed: true });
    await expect(completeButton(page)).toBeHidden();
    await expect(page.getByTestId("score-button-X")).toBeHidden();
    await cell(page, 1, 1, 1).click();
    // 閉じたテンキーを開き直す動きが終わってから押す。
    await expectKeypadSettled(page);
    await page.getByTestId("score-button-X").click();
    await expect(completeButton(page)).toBeVisible();

    // 入力中への変更の保存を待って再読み込みし、入力を完了するボタンが表示され続けることを確かめる。
    await expect
      .poll(() => status(roundId), { timeout: 15_000 })
      .toBe("in_progress");
    await reload(page);
    await expect(completeButton(page)).toBeVisible();
  });

  test("オフラインで、空のマスがあるラウンドの入力を完了するボタンを押して確認で完了するを選ぶと、ラウンド一覧へ移り、オンラインに戻ると完了として保存される", async ({
    page,
  }) => {
    // 空のマスがあるラウンドを開いてオフラインにし、入力を完了するボタンを押して確認ダイアログを開く。
    const roundId = await openRound(page);
    await waitForServiceWorkerControl(page);
    await goOffline(page.context());
    await completeButton(page).click();
    await expect(page.getByTestId("confirm-dialog-confirm")).toBeVisible();

    // 確認で完了するを選び、ラウンド一覧へ移る。
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page).toHaveURL(/\/rounds$/);

    // オンラインに戻り、完了として保存されたことを確かめる。
    await comeBackOnline(page.context(), page);
    await expect
      .poll(() => status(roundId), { timeout: 15_000 })
      .toBe("completed");
  });
});

const DISABLE_ROUND_RPC = "**/rest/v1/rpc/disable_round";

test.describe("削除する", () => {
  // 共有ユーザーのホームは他のテストのラウンドも含むため、名前を一意にして行を特定する。
  async function createNamedRound(prefix: string) {
    const name = `${prefix}-${Date.now()}`;
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name,
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    });
    return { name, roundId };
  }

  async function openList(page: Page, name: string, roundId: string) {
    await page.goto("/rounds");
    await waitForHydration(page);
    // 入力中の区画は端末の保存から読むため、一括の取得の反映を待ってから操作する(区画へ移ると、開いたメニューが作り直される)。
    await expectRoundBasesFetched(page, { roundIds: [roundId] });
    return {
      row: page.locator("li", { hasText: name }),
      link: page.getByRole("link", { name: new RegExp(name) }),
    };
  }

  // メニューを開き、削除を選ぶ。メニューの項目と確認ダイアログは画面の最上位に描かれるため、pageから探す。
  async function chooseDelete(page: Page, scope: Page | Locator = page) {
    await scope.getByTestId("round-menu-trigger").click();
    await page.getByTestId("round-delete").click();
  }

  // 復帰後に、削除がサーバーへ届いたことを確かめる。
  async function expectDeletedOnServer(roundId: string) {
    const { supabase } = await signInAsTestUser(
      getSharedEmail(),
      SHARED_PASSWORD,
    );
    try {
      await expect
        .poll(
          async () => {
            const { data } = await supabase
              .from("rounds")
              .select("disabled_at")
              .eq("id", roundId);
            return data?.[0]?.disabled_at ?? null;
          },
          { timeout: 15_000 },
        )
        .not.toBeNull();
    } finally {
      await supabase.auth.stopAutoRefresh();
    }
  }

  test("ホームでカードのメニューから削除を選んで確認すると、確認ダイアログが閉じ、ラウンドがホームから消える", async ({
    page,
  }) => {
    // カードのメニューを開き、削除を選べることを確かめる。
    const { name, roundId } = await createNamedRound("ホームから削除");
    const { row, link } = await openList(page, name, roundId);
    await expect(page.getByTestId("round-delete")).toBeHidden();
    await row.getByTestId("round-menu-trigger").click();
    await expect(page.getByTestId("round-delete")).toBeVisible();

    // 削除を選び、確認ダイアログが開くことを確かめる。
    await page.getByTestId("round-delete").click();
    await expect(page.getByTestId("confirm-dialog-confirm")).toBeVisible();
    await expect(page.getByTestId("confirm-dialog-cancel")).toBeVisible();

    // 確認し、ダイアログが閉じてラウンドがホームから消えることを確かめる。
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page.getByTestId("confirm-dialog-confirm")).toBeHidden();
    await expect(link).toBeHidden();
  });

  test("ラウンド詳細のヘッダーのメニューから削除を選んで確認すると、ホームへ移ってラウンドが表示されず、ブラウザの戻るで削除したラウンドの詳細へ戻らない", async ({
    page,
  }) => {
    // ホームからラウンドの詳細を開く。
    const { name, roundId } = await createNamedRound("詳細から削除");
    const { link } = await openList(page, name, roundId);
    // 戻る先の履歴を作るため、詳細はホームから開く。
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${roundId}$`));

    // ヘッダーのメニューを開き、ラウンドの削除を選べることを確かめる。
    await page.getByTestId("round-menu-trigger").click();
    await expect(page.getByTestId("round-delete")).toBeVisible();

    // ラウンドの削除を選び、確認ダイアログが開くことを確かめる。
    await page.getByTestId("round-delete").click();
    await expect(page.getByTestId("confirm-dialog-confirm")).toBeVisible();

    // 確認し、ホームへ移ってラウンドが表示されないことを確かめる。
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page).toHaveURL(/\/rounds$/);
    await expect(link).toBeHidden();

    // ブラウザの戻るを押し、削除したラウンドの詳細でなく、最初に開いたホームへ戻ることを確かめる。
    await page.goBack();
    await expect(page).toHaveURL(/\/rounds$/);
    await expect(link).toBeHidden();
  });

  test("ラウンド詳細のヘッダーのメニューを開いたまま「戻る」を1回押すと、ホームへ移り、ラウンドは削除されずに表示される", async ({
    page,
  }) => {
    // ホームからラウンドの詳細を開く。
    const { name, roundId } = await createNamedRound("メニュー外の戻る");
    const { link } = await openList(page, name, roundId);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${roundId}$`));

    // ヘッダーのメニューを開く。
    await page.getByTestId("round-menu-trigger").click();
    await expect(page.getByTestId("round-delete")).toBeVisible();

    // メニューを閉じる操作を挟まず「戻る」を押すと、ホームへ移り、ラウンドが残っている。
    await page.getByRole("link", { name: roundsText("back") }).click();
    await expect(page).toHaveURL(/\/rounds$/);
    await expect(link).toBeVisible();
  });

  test("オフラインのホームで削除を確認すると、ダイアログがすぐ閉じてラウンドがホームから消え、オンラインに戻った後に再読み込みしても表示されない", async ({
    page,
  }) => {
    // オフラインのホームで削除を選んで確認し、ダイアログがすぐ閉じてラウンドがホームから消えることを確かめる。
    const { name, roundId } = await createNamedRound("オフライン一覧削除");
    const { row, link } = await openList(page, name, roundId);
    await expect(link).toBeVisible();
    await waitForServiceWorkerControl(page);
    await goOffline(page.context());
    await chooseDelete(page, row);
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page.getByTestId("confirm-dialog-confirm")).toBeHidden();
    await expect(link).toBeHidden();

    // オンラインに戻り、削除がサーバーへ届いた後に再読み込みしても、ラウンドが表示されないことを確かめる。
    await comeBackOnline(page.context(), page);
    await expectDeletedOnServer(roundId);
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("new-round-fab")).toBeVisible();
    await expect(link).toBeHidden();
  });

  test("オフラインで開始したラウンドの詳細で、オフラインのまま削除を確認するとホームへ移り、オンラインに戻った後に再読み込みしても表示されない", async ({
    page,
  }) => {
    // オフラインでラウンドを開始し、開いた設定ダイアログを閉じる。
    await openNewRoundThenGoOffline(page);
    await startRoundOffline(page);
    const roundId = page.url().split("/").pop() ?? "";
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // ヘッダーのメニューから削除を選んで確認し、ホームへ移ることを確かめる。
    await chooseDelete(page);
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page).toHaveURL(/\/rounds$/);

    // オンラインに戻り、削除がサーバーへ届いた後に再読み込みしても、ラウンドが表示されないことを確かめる。
    await comeBackOnline(page.context(), page);
    await expectDeletedOnServer(roundId);
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("new-round-fab")).toBeVisible();
    await expect(page.locator(`a[href="/rounds/${roundId}"]`)).toHaveCount(0);
  });

  test("削除する権限が無く削除が拒否されたときは、ホームを再読み込みするとラウンドが再び表示され、エラーメッセージは表示されない", async ({
    page,
  }) => {
    // 別のユーザーの権限で削除が送られるホームで削除を選んで確認し、拒否されて操作の列から破棄されるのを待つ。
    const { name, roundId } = await createNamedRound("認可で拒否");
    const outsider = {
      email: `outsider-${randomUUID()}@example.com`,
      password: "password-e2e-outsider",
    };
    await createConfirmedUser(outsider);
    const outsiderDevice = await openOtherDevice(
      outsider.email,
      outsider.password,
    );
    let rejectedStatus = 0;
    // 認可で拒否させるため、削除の要求を別のユーザーの権限で送る。
    await page.route(DISABLE_ROUND_RPC, async (route) => {
      rejectedStatus = await forwardAs(route, outsiderDevice.supabase);
    });
    const { row, link } = await openList(page, name, roundId);
    await chooseDelete(page, row);
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect.poll(() => rejectedStatus).toBe(403);
    await expectNoPendingOps(page, roundId);

    // 再読み込みし、ラウンドが再び表示され、エラーメッセージが表示されないことを確かめる。
    await page.reload();
    await waitForHydration(page);
    await expect(link).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /./ })).toHaveCount(
      0,
    );
  });
});
