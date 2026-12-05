import { randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  clickSignInAndAwaitRounds,
  createConfirmedUser,
  getSharedEmail,
  injectStoredSession,
  SHARED_AUTH_STATE_PATH,
  SHARED_PASSWORD,
  signOutFromSettings,
  signUpAndSignIn,
  waitForHydration,
} from "../helpers/auth";
import { resetOtpSendInterval } from "../helpers/auth-db";
import { expectKeypadSettled } from "../helpers/keypad";
import {
  addOwner,
  beginAs,
  type DbSession,
  expectWaitingForLock,
  withDbSessions,
  withLocalDb,
} from "../helpers/local-db";
import { getOtpCodeFromMailpit, mailIds } from "../helpers/mailpit";
import {
  expectNoUnackedOps,
  expectOpCounts,
  expectStoredRoundRevision,
  storedBaseSummary,
} from "../helpers/op-log";
import {
  clearShotAs,
  getDistanceIds,
  getRoundRow,
  goOnline,
  openOtherDevice,
  recordShotAs,
  savedRoundCount,
  updateRound,
} from "../helpers/other-device";
import { expectRoundBasesFetched } from "../helpers/reference-data";
import {
  type Credentials,
  createRoundFixture,
  signInFreshUser,
} from "../helpers/round-fixtures";
import { editRoundName, roundName } from "../helpers/round-name";
import {
  createRound,
  expectNoSyncStatus,
  signInAsTestUser,
} from "../helpers/rounds";
import { cell, expectCells, expectPointedCell } from "../helpers/score-cells";
import {
  comeBackOnline,
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";
import { revokeAllSessions } from "../helpers/session-revoke";
import { placeSyncGeneration } from "../helpers/sync-generation";
import { mockTurnstile, waitForTurnstileToken } from "../helpers/turnstile";

const authText = translatorFor("auth");
const roundsText = translatorFor("rounds");

test.use({ storageState: SHARED_AUTH_STATE_PATH });

// supabase/config.tomlのjwt_expiry（3600秒）を越える時間。
const PAST_JWT_EXPIRY_MS = 3_600_000 + 60_000;
const RECORD_SHOTS_RPC = "**/rest/v1/rpc/record_shots";

let roundId: string;

test.beforeEach(async ({ storageState }) => {
  // サインアウトで始めるケースは自分の利用者とラウンドを作る。ここで作ると、並列のケースが共有の利用者のOTPを取り合う。
  if (storageState !== SHARED_AUTH_STATE_PATH) return;
  roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "同期テスト",
    roundDate: "2026-08-24",
    format: "outdoor",
    bowType: "recurve",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
});

async function openRound(page: Page) {
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
}

// ラウンド名を変更して保存する。保存は操作の列に積まれ、update_round RPCで送信される。
async function saveRoundName(page: Page, name: string) {
  await editRoundName(page, name);
}

async function reloadRound(page: Page) {
  await page.reload();
  await waitForHydration(page);
}

// 保存された生きている矢を「エンド-マスの番号:点数」の配列で、文字列の順に返す。
async function savedShots(supabase: SupabaseClient, distanceId: string) {
  const { data, error } = await supabase
    .from("shots")
    .select("end_number, shot_number, score_str")
    .eq("distance_id", distanceId)
    .is("disabled_at", null);
  if (error) throw error;
  return data
    .map((shot) => `${shot.end_number}-${shot.shot_number}:${shot.score_str}`)
    .sort();
}

async function expectSavedShots(
  supabase: SupabaseClient,
  distanceId: string,
  expected: string[],
) {
  await expect
    .poll(() => savedShots(supabase, distanceId), { timeout: 30_000 })
    .toEqual(expected);
}

// 一覧と詳細の行き来は、ハブの常駐を確かめるため、画面を読み込み直さないリンクの遷移で行う。
async function backToList(page: Page) {
  await page.getByRole("link", { name: roundsText("back") }).click();
  await expect(page).toHaveURL(/\/rounds$/);
}

async function openFromList(page: Page, name: string) {
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByTestId("round-summary")).toBeVisible();
}

async function createNamedRound(email: string, password: string, name: string) {
  const id = await createRound({
    email,
    password,
    name,
    roundDate: "2026-08-24",
    format: "outdoor",
    bowType: "recurve",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  const { supabase } = await signInAsTestUser(email, password);
  const [distanceId] = await getDistanceIds(supabase, id);
  return { id, name, distanceId, supabase };
}

function uniqueName(label: string) {
  return `${label}-${randomUUID().slice(0, 8)}`;
}

async function signInOnPage(
  page: Page,
  user: { email: string; password: string },
) {
  await page.getByPlaceholder("you@example.com").fill(user.email);
  await resetOtpSendInterval(user.email);
  const previous = await mailIds(user.email);
  await waitForTurnstileToken(page, 1);
  await page.getByRole("button", { name: authText("emailContinue") }).click();
  await expect(
    page.getByPlaceholder(authText("otpCodePlaceholder")),
  ).toBeVisible();
  await page
    .getByPlaceholder(authText("otpCodePlaceholder"))
    .fill(await getOtpCodeFromMailpit(user.email, previous));
  await clickSignInAndAwaitRounds(
    page,
    page.getByRole("button", { name: authText("otpVerify"), exact: true }),
  );
}

async function signOutOnPage(page: Page) {
  await signOutFromSettings(page);
  // 水和の前に入力すると、メールアドレス欄が水和で空に戻るため、水和を待つ。
  await waitForHydration(page);
}

// ラウンド一覧にそのラウンドへのリンクが何件あるか。
function roundLinks(page: Page, id: string) {
  return page.locator(`a[href="/rounds/${id}"]`);
}

// 他の端末のクライアントと距離のIDが要るテスト用に、指定した構成のラウンドを作り直す。
async function createSyncRound(input: {
  distances: { distance: number; totalEnds: number; arrowsPerEnd: number }[];
}) {
  roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "自動解決テスト",
    roundDate: "2026-08-24",
    format: "outdoor",
    bowType: "recurve",
    distances: input.distances,
  });
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const distanceIds = await getDistanceIds(device.supabase, roundId);
  return { ...device, distanceIds };
}

test("ラウンドの詳細で点数を記録すると、送信中も保存の後も同期の状態が表示されず、点数が保存される", async ({
  page,
}) => {
  // 点数の送信を止めて点数を記録し、送信中に同期の状態が表示されないことを確かめる。
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const [distanceId] = await getDistanceIds(device.supabase, roundId);
  let requested = false;
  let releaseRequest: () => void = () => {};
  const requestGate = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  await page.route(RECORD_SHOTS_RPC, async (route) => {
    requested = true;
    await requestGate;
    await route.continue();
  });
  await openRound(page);
  await expect(page.getByTestId("round-summary")).toBeVisible();
  await expectNoSyncStatus(page);
  await page.getByTestId("score-button-10").click();
  await expect.poll(() => requested).toBe(true);
  await expectCells(page, 1, 1, ["10", null, null]);
  await expectNoSyncStatus(page);

  // 送信を通し、点数が保存された後も同期の状態が表示されないことを確かめる。
  releaseRequest();
  await expectSavedShots(device.supabase, distanceId, ["1-1:10"]);
  await expectNoSyncStatus(page);
});

test("オフラインで点数を記録してその矢を消し、別の点数を記録してラウンドの名前を保存すると、オンラインに戻った後、操作なしで名前と最後の点数だけが保存され、再読み込みしても最後の点数が表示される", async ({
  page,
}) => {
  // オフラインで10を記録してその矢を消し、9を記録してから、ラウンドの名前を保存する。
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const [distanceId] = await getDistanceIds(device.supabase, roundId);
  await openRound(page);
  await page.context().setOffline(true);
  await page.getByTestId("score-button-10").click();
  await cell(page, 1, 1, 1).click();
  // 閉じたテンキーを開き直す動きが終わってから押す。
  await expectKeypadSettled(page);
  await page.getByTestId("score-button-clear").click();
  await page.getByTestId("score-button-9").click();
  await expectCells(page, 1, 1, ["9", null, null]);
  await saveRoundName(page, "オンライン復帰テスト");
  await expect(roundName(page)).toContainText("オンライン復帰テスト");

  // オンラインに戻り、操作なしで名前と最後の点数だけが保存されることを確かめる。
  // ページの再読み込みや再訪問をせず、オンライン復帰のイベントだけで送らせる。
  await goOnline(page);
  await expect
    .poll(async () => (await getRoundRow(device.supabase, roundId)).name, {
      timeout: 15_000,
    })
    .toBe("オンライン復帰テスト");
  await expectSavedShots(device.supabase, distanceId, ["1-1:9"]);

  // 再読み込みし、最後の点数だけが表示されることを確かめる。
  await reloadRound(page);
  await expectCells(page, 1, 1, ["9", null, null]);
});

test("他の端末が同じマスへ先に記録した後でオンラインに戻ると、この端末の点数だけがそのマスに残り、再読み込みしても2本の矢にならない", async ({
  page,
}) => {
  // オフラインで先頭のマスに10を記録し、他の端末が同じマスへ先に9を記録する。
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const [distanceId] = await getDistanceIds(device.supabase, roundId);
  await openRound(page);
  await page.context().setOffline(true);
  await page.getByTestId("score-button-10").click();
  await expectCells(page, 1, 1, ["10", null, null]);
  await recordShotAs(
    device.supabase,
    { distanceId, endNumber: 1, shotNumber: 1 },
    { scoreStr: "9", scoreInt: 9 },
  );

  // オンラインに戻り、後から保存されたこの端末の点数だけがそのマスに残ることを確かめる。
  await goOnline(page);
  await expectSavedShots(device.supabase, distanceId, ["1-1:10"]);

  // 再読み込みして、そのマスに1つだけ表示されることを確かめる。
  await reloadRound(page);
  await expectCells(page, 1, 1, ["10", null, null]);
});

test("他の端末が同じエンドの別のマスへ記録した後でオンラインに戻ると、両方の矢が保存され、再読み込みしてどちらも表示される", async ({
  page,
}) => {
  // オフラインで先頭のマスに10を記録し、他の端末が2番目のマスへ8を記録する。
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const [distanceId] = await getDistanceIds(device.supabase, roundId);
  await openRound(page);
  await page.context().setOffline(true);
  await page.getByTestId("score-button-10").click();
  await expectCells(page, 1, 1, ["10", null, null]);
  await recordShotAs(
    device.supabase,
    { distanceId, endNumber: 1, shotNumber: 2 },
    { scoreStr: "8", scoreInt: 8 },
  );

  // オンラインに戻り、両方の矢が保存されることを確かめる。
  await goOnline(page);
  await expectSavedShots(device.supabase, distanceId, ["1-1:10", "1-2:8"]);

  // 再読み込みして、どちらも表示されることを確かめる。
  await reloadRound(page);
  await expectCells(page, 1, 1, ["10", "8", null]);
});

test("一つ戻るは、他の端末が同じエンドの別のマスへ記録した矢を消さない", async ({
  page,
}) => {
  // オフラインで先頭のマスに10を記録し、他の端末が2番目のマスへ8を記録した後、オンラインに戻る。
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const [distanceId] = await getDistanceIds(device.supabase, roundId);
  await openRound(page);
  await page.context().setOffline(true);
  await page.getByTestId("score-button-10").click();
  await expectCells(page, 1, 1, ["10", null, null]);
  await recordShotAs(
    device.supabase,
    { distanceId, endNumber: 1, shotNumber: 2 },
    { scoreStr: "8", scoreInt: 8 },
  );
  await goOnline(page);
  await expectSavedShots(device.supabase, distanceId, ["1-1:10", "1-2:8"]);

  // 一つ戻り、この端末の矢だけが消えることを確かめる。
  await page.getByTestId("score-button-undo").click();
  await expectSavedShots(device.supabase, distanceId, ["1-2:8"]);
  await reloadRound(page);
  await expectCells(page, 1, 1, [null, "8", null]);
});

test("他の端末が消したマスを知らずに直すと、直した点数で再び表示され、直したマスを他の端末が後で消すと空になる", async ({
  page,
}) => {
  // 先頭のマスに10を記録済みのラウンドを開き、オフラインにして、他の端末にそのマスを消させる。
  const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "他端末の消去テスト",
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    shots: [
      {
        distanceIndex: 0,
        endNumber: 1,
        shotNumber: 1,
        scoreStr: "10",
        scoreInt: 10,
      },
    ],
  });
  const [distanceId] = await getDistanceIds(device.supabase, roundId);
  const cellOnServer = { distanceId, endNumber: 1, shotNumber: 1 };
  await openRound(page);
  await expectCells(page, 1, 1, ["10", null, null]);
  await page.context().setOffline(true);
  await clearShotAs(device.supabase, cellOnServer);

  // 消されたと知らずにそのマスを7に直し、オンラインに戻ると、7で保存される。
  await cell(page, 1, 1, 1).click();
  await page.getByTestId("score-button-7").click();
  await goOnline(page);
  await expectSavedShots(device.supabase, distanceId, ["1-1:7"]);
  await reloadRound(page);
  await expectCells(page, 1, 1, ["7", null, null]);

  // 他の端末が直したマスを後で消すと、再読み込みで空になる。
  await clearShotAs(device.supabase, cellOnServer);
  await expectSavedShots(device.supabase, distanceId, []);
  await reloadRound(page);
  await expectCells(page, 1, 1, [null, null, null]);
});

test("オフラインで入力を完了にした後に、他の端末がラウンドの名前を変えると、オンラインに戻った後、他の端末でも完了と他の端末の名前の両方が保存され、開き直しても完了のままである", async ({
  page,
}) => {
  // オフラインで入力を完了にし、ラウンド一覧へ移る。
  const { supabase } = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  await openRound(page);
  await waitForServiceWorkerControl(page);
  await page.context().setOffline(true);
  await page.getByTestId("complete-round-button").click();
  await page.getByTestId("confirm-dialog-confirm").click();
  await expect(page).toHaveURL(/\/rounds$/);

  // 他の端末が名前を変えた後でオンラインに戻り、完了と他の端末の名前の両方が保存されることを確かめる。
  await updateRound(supabase, roundId, { name: "他端末の名前" });
  await goOnline(page);
  await expect
    .poll(
      async () => {
        const row = await getRoundRow(supabase, roundId);
        return { status: row.status, name: row.name };
      },
      { timeout: 15_000 },
    )
    .toEqual({ status: "completed", name: "他端末の名前" });

  // ラウンドを開き直し、入力を完了するボタンが表示されないことを確かめる。
  await openRound(page);
  await expect(page.getByTestId("round-summary")).toBeVisible();
  await expect(page.getByTestId("complete-round-button")).toBeHidden();
});

test("オフラインで点数を記録してラウンド一覧へ移り、オンラインに戻ると、そのラウンドを開き直さずに点数が保存される", async ({
  page,
}) => {
  // オフラインで点数を記録する。
  const { supabase, distanceIds } = await createSyncRound({
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  await openRound(page);
  await waitForServiceWorkerControl(page);
  await page.context().setOffline(true);
  await page.getByTestId("score-button-10").click();
  // 点数は保存の完了後に表示されるため、一覧へ移る前に端末へ保存済みである。
  await expectCells(page, 1, 1, ["10", null, null]);

  await backToList(page);

  // オンラインに戻り、そのラウンドを開き直さずに点数が保存されることを確かめる。
  await goOnline(page);
  await expectSavedShots(supabase, distanceIds[0], ["1-1:10"]);
});

test("送信に失敗した点数を残してアプリを閉じ、通信のある状態でラウンド一覧を開くと、そのラウンドを開かずに点数が保存される", async ({
  page,
}) => {
  // 送信が失敗する状態で点数を記録し、送信の失敗を待つ。
  const { supabase, distanceIds } = await createSyncRound({
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  let attempts = 0;
  await page.route(RECORD_SHOTS_RPC, async (route) => {
    attempts++;
    await route.abort("failed");
  });
  await openRound(page);
  await page.getByTestId("score-button-10").click();
  await expect.poll(() => attempts).toBeGreaterThan(0);

  // アプリを閉じ、通信のある状態でラウンド一覧を開いて、そのラウンドを開かずに点数が保存されることを確かめる。
  const context = page.context();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto("/rounds");
  await waitForHydration(reopened);
  await expectSavedShots(supabase, distanceIds[0], ["1-1:10"]);
});

test("オフラインで開始したラウンドに点数を記録してラウンド一覧へ移り、オンラインに戻ると、そのラウンドを開き直さずに保存されて矢は射手1になり、一覧に1件だけ表示され、開くと点数が表示される", async ({
  page,
}) => {
  // オフラインで、距離を持つプリセットを選んでラウンドを開始する。
  await page.goto("/rounds/new");
  await waitForHydration(page);
  await waitForServiceWorkerControl(page);
  await expectRoundBasesFetched(page);
  const preset = page
    .getByTestId("round-preset-button")
    .filter({ hasText: "WA 1440" });
  await preset.click();
  await expect(preset).toHaveAttribute("aria-pressed", "true");
  await goOffline(page.context());
  await page.getByTestId("round-start-button").click();
  await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
  await waitForHydration(page);
  const id = page.url().split("/").pop() as string;

  // 先頭のマスに点数を記録して、ラウンド一覧へ移る。
  await page.getByTestId("score-button-10").click();
  await expect(cell(page, 1, 1, 1)).toHaveText("10");

  await backToList(page);

  // オンラインに戻り、そのラウンドが保存されたことを確かめる。
  await comeBackOnline(page.context(), page);
  const { supabase } = await signInAsTestUser(
    getSharedEmail(),
    SHARED_PASSWORD,
  );
  await expect
    .poll(() => savedRoundCount(supabase, id), { timeout: 30_000 })
    .toBe(1);

  const [distanceId] = await getDistanceIds(supabase, id);
  await expect
    .poll(
      async () => {
        const { data, error } = await supabase
          .from("shots")
          .select("end_number, shot_number, score_str, shooter_number")
          .eq("distance_id", distanceId);
        if (error) throw error;
        return data;
      },
      { timeout: 30_000 },
    )
    .toEqual([
      { end_number: 1, shot_number: 1, score_str: "10", shooter_number: 1 },
    ]);

  // ラウンド一覧を読み込み直し、そのラウンドが1件だけ表示されることを確かめる。
  await page.reload();
  await waitForHydration(page);
  await expect(roundLinks(page, id)).toHaveCount(1);

  // ラウンドを開いて読み込み直し、点数が表示されることを確かめる。
  await roundLinks(page, id).click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${id}$`));
  await reloadRound(page);
  await expect(cell(page, 1, 1, 1)).toHaveText("10");
});

// サーバー側でセッションを失効させるため、共有のユーザーではなく使い捨てのユーザーで行う。
test.describe("サインインが切れた後の再送", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("サインインが切れて送れなかった点数は、ラウンド一覧にいるままサインインし直すと、そのラウンドを開き直さずに保存される", async ({
    page,
  }) => {
    // 使い捨てのユーザーでサインインし、送信が失敗する状態で点数を記録する。
    // 時計は画面遷移より前に差し替える必要があるため、サインインの前に呼ぶ。
    const credentials = {
      email: `e2e-sync-expired-${Date.now()}-${randomUUID().slice(0, 8)}@aims.test`,
      password: "password-e2e-sync",
    };
    await page.clock.install();
    await signUpAndSignIn(page, credentials);
    roundId = await createRound({
      ...credentials,
      name: "失効テスト",
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    });
    const device = await openOtherDevice(
      credentials.email,
      credentials.password,
    );
    const [distanceId] = await getDistanceIds(device.supabase, roundId);
    await mockTurnstile(page);
    let attempts = 0;
    await page.route(RECORD_SHOTS_RPC, async (route) => {
      attempts++;
      await route.abort("failed");
    });
    await openRound(page);
    await page.getByTestId("score-button-10").click();
    await expect.poll(() => attempts).toBeGreaterThan(0);

    await backToList(page);

    // サーバー側でセッションを失効させ、通信を戻し、アクセストークンの期限を過ぎさせる。
    // 更新の拒否を検知した共通のガードがサインイン画面へ移す。
    // テストからサインイン画面を開くと、ガードの遷移と競合して中断されるため、ガードの遷移を待つ。
    await revokeAllSessions(credentials);
    await page.unroute(RECORD_SHOTS_RPC);
    await page.clock.fastForward(PAST_JWT_EXPIRY_MS);
    await expect(page).toHaveURL(/\/signin(\?|$)/);
    await waitForHydration(page);

    // サインインし直してラウンド一覧へ戻り、そのラウンドを開き直さずに点数が保存されることを確かめる。
    await signInOnPage(page, credentials);
    await expect(page).toHaveURL(/\/rounds$/);
    await expectSavedShots(device.supabase, distanceId, ["1-1:10"]);
  });
});

test("別の利用者の未送信の点数が残る端末でサインインして点数を記録しても、別の利用者の点数は送られず、表示されない", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing application URL in e2e test.");
  // 利用者Aでサインインする。
  const userA = {
    email: `user-a-${randomUUID()}@example.com`,
    password: "password-e2e-a",
  };
  const userB = {
    email: `user-b-${randomUUID()}@example.com`,
    password: "password-e2e-b",
  };
  await createConfirmedUser(userA);
  await createConfirmedUser(userB);
  const roundA = await createNamedRound(
    userA.email,
    userA.password,
    uniqueName("利用者A"),
  );
  const roundB = await createNamedRound(
    userB.email,
    userB.password,
    uniqueName("利用者B"),
  );
  await context.clearCookies();
  await mockTurnstile(page);
  // 利用者Aの点数の送信は、利用者Bの間も失敗させ続け、試行の回数を数える。
  let attemptsOfA = 0;
  await page.route(RECORD_SHOTS_RPC, async (route) => {
    const isA = (route.request().postData() ?? "").includes(roundA.distanceId);
    if (!isA) {
      await route.continue();
      return;
    }
    attemptsOfA++;
    await route.abort("failed");
  });
  // 利用者Aは、ラウンドの準備で確認済みのセッションを渡す(画面のサインインは同じ宛先の送信間隔を待つため)。
  await injectStoredSession(context, baseURL, userA.email);
  await page.goto("/rounds");
  await waitForHydration(page);

  await openFromList(page, roundA.name);

  // 利用者Aのラウンドで、送信が失敗する状態で点数を記録する。
  await page.getByTestId("score-button-10").click();
  await expect.poll(() => attemptsOfA).toBeGreaterThan(0);

  await signOutOnPage(page);

  // 利用者Bでサインインする。
  const attemptsBeforeB = attemptsOfA;
  await injectStoredSession(context, baseURL, userB.email);
  await page.goto("/rounds");
  await waitForHydration(page);

  await openFromList(page, roundB.name);

  // 利用者Bのラウンドで点数を記録して保存されるのを確かめ、利用者Aの点数が送られず、保存されていないことを確かめる。
  await page.getByTestId("score-button-9").click();
  await expectSavedShots(roundB.supabase, roundB.distanceId, ["1-1:9"]);
  expect(attemptsOfA).toBe(attemptsBeforeB);
  expect(await savedShots(roundA.supabase, roundA.distanceId)).toEqual([]);

  await backToList(page);
  await expect(page.getByText(roundA.name)).toHaveCount(0);
});

// 公開APIを、利用者のアクセストークンで呼ぶ。数値の書き方をそのまま届けるため、本文は文字列で渡す。
async function postRpc(supabase: SupabaseClient, fn: string, body: string) {
  const { data } = await supabase.auth.getSession();
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${fn}`,
    {
      method: "POST",
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
        authorization: `Bearer ${data.session?.access_token}`,
        "content-type": "application/json",
      },
      body,
    },
  );
  if (response.ok) return { status: response.status, code: null };
  const { code } = (await response.json()) as { code: string };
  return { status: response.status, code };
}

// 射手の番号の受理と拒否の代表。番号の値の網羅はpgTAPで確かめる。nullは、番号のキーの省略を表す。
const ACCEPTED_NUMBER = "4";
const REJECTED_NUMBERS = [null, "5"];
const accepted = { status: 200, code: null };
const rejected = { status: 422, code: "PT422" };

test("矢の記録の公開APIは、どの所有者も持たない番号4を受理して保存し、番号の省略と5をHTTP 422のPT422で拒否する", async () => {
  const { supabase } = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const [distanceId] = await getDistanceIds(supabase, roundId);
  // 値ごとに別のマスへ記録する。
  const record = (number: string | null, shotNumber: number) => {
    const shooter = number === null ? "" : `,"shooter_number":${number}`;
    return postRpc(
      supabase,
      "record_shots",
      `{"p_shots":[{"shot_event_id":"${randomUUID()}","distance_id":"${distanceId}","end_number":1,"shot_number":${shotNumber},"score_str":"10","score_int":10${shooter}}]}`,
    );
  };

  expect(await record(ACCEPTED_NUMBER, 1)).toEqual(accepted);
  for (const [index, number] of REJECTED_NUMBERS.entries()) {
    expect(await record(number, index + 2), `番号 ${number}`).toEqual(rejected);
  }

  const { data, error } = await supabase
    .from("shots")
    .select("shot_number, shooter_number")
    .eq("distance_id", distanceId)
    .order("shot_number");
  expect(error).toBeNull();
  expect(data).toEqual([{ shot_number: 1, shooter_number: 4 }]);
});

test("唯一の所有者がラウンドから抜ける公開APIは、コード23514で拒否し、所有者は残る", async () => {
  const { supabase, userId } = await openOtherDevice(
    getSharedEmail(),
    SHARED_PASSWORD,
  );

  const left = await supabase.rpc("leave_round", { p_round_id: roundId });

  expect(left.error?.code).toBe("23514");
  const { data, error } = await supabase
    .from("round_owners")
    .select("user_id")
    .eq("round_id", roundId);
  expect(error).toBeNull();
  expect(data).toEqual([{ user_id: userId }]);
});

// 同じ距離の作成を、指定した接続から呼ぶ。
function createDistanceOn(
  session: DbSession,
  ids: { eventId: string; distanceId: string },
) {
  const result = session.client.query<{ result: Record<string, unknown> }>(
    `select public.create_distance($1, $2, $3, 'b', 30, 12, 3,
       'a1000000-0000-0000-0000-000000000001', true) as result`,
    [ids.eventId, ids.distanceId, roundId],
  );
  // 待ちの確認が先に失敗しても、接続を閉じるときの失敗を未処理にしない。
  result.catch(() => undefined);
  return result;
}

// 保存された距離と、その作成の履歴の件数。
function distanceCounts(distanceId: string) {
  return withLocalDb(async (client) => {
    const { rows } = await client.query(
      `select (select count(*)::int from public.distances where id = $1) as distances,
              (select count(*)::int from public.distance_events where distance_id = $1) as events`,
      [distanceId],
    );
    return rows[0];
  });
}

const createdDistance = { revision: 1, applied: true, reason: null };

test("未確定の同じ作成と並行する距離の作成は、先の確定を待って記録した結果を返し、距離は1つになる", async () => {
  const { userId } = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const ids = { eventId: randomUUID(), distanceId: randomUUID() };
  const results = await withDbSessions(2, async ([first, second]) => {
    await beginAs(first, userId);
    await beginAs(second, userId);
    const firstResult = await createDistanceOn(first, ids);
    const waiting = createDistanceOn(second, ids);
    await expectWaitingForLock(second);
    await first.client.query("commit");
    const secondResult = await waiting;
    await second.client.query("commit");
    return [firstResult, secondResult].map((r) => r.rows[0].result);
  });

  expect(results).toEqual([createdDistance, createdDistance]);
  expect(await distanceCounts(ids.distanceId)).toEqual({
    distances: 1,
    events: 1,
  });
});

test("操作の照合の後に同じ作成が確定しても、距離の作成は拒否せず記録した結果を返し、距離は1つになる", async () => {
  const { userId } = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  const ids = { eventId: randomUUID(), distanceId: randomUUID() };
  const results = await withDbSessions(3, async ([first, second, blocker]) => {
    await beginAs(first, userId);
    await beginAs(second, userId);
    const firstResult = await createDistanceOn(first, ids);
    // 関数を変えずに、後の要求を操作の照合と距離IDの確認の間で待たせる。関数がその間で的の表を読むことに依る。
    await blocker.client.query("begin");
    const lock = blocker.client.query(
      "lock table public.target_faces in access exclusive mode",
    );
    lock.catch(() => undefined);
    await expectWaitingForLock(blocker);
    const waiting = createDistanceOn(second, ids);
    await expectWaitingForLock(second);
    await first.client.query("commit");
    await lock;
    await blocker.client.query("commit");
    const secondResult = await waiting;
    await second.client.query("commit");
    return [firstResult, secondResult].map((r) => r.rows[0].result);
  });

  expect(results).toEqual([createdDistance, createdDistance]);
  expect(await distanceCounts(ids.distanceId)).toEqual({
    distances: 1,
    events: 1,
  });
});

// ラウンドを、名前の変更と矢の記録の前の時点へ戻す。バックアップからの書き戻しで、サーバーが端末の写しより古くなった状態にする。
function rewindRound(id: string, name: string) {
  return withLocalDb(async (client) => {
    await client.query("begin");
    await client.query("delete from public.shot_events where round_id = $1", [
      id,
    ]);
    await client.query("delete from public.shots where round_id = $1", [id]);
    await client.query(
      "delete from public.round_events where round_id = $1 and revision > 1",
      [id],
    );
    await client.query(
      "update public.rounds set name = $2, revision = 1 where id = $1",
      [id, name],
    );
    await client.query("commit");
  });
}

test.describe("サーバーが端末の写しより古くなった後の取り込み直し", () => {
  // 同期の世代を変えるため、ほかのケースと同時に実行しない。
  test.use({ syncGenerationAccess: "exclusive" });

  test("サーバーより新しい内容を持つ端末は、同期の世代が変わった後に開くと、サーバーの内容を表示し、未送信の点数を保存する", async ({
    page,
  }) => {
    // 名前を変えたラウンドを開き、点数を1本記録して、端末に新しい内容と確定済みの記録を持たせる。
    const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
    const [distanceId] = await getDistanceIds(device.supabase, roundId);
    await updateRound(device.supabase, roundId, { name: "戻す前の名前" });
    await openRound(page);
    await expect(roundName(page)).toContainText("戻す前の名前");
    await expectStoredRoundRevision(page, roundId, 2);
    await page.getByTestId("score-button-10").click();
    await expectSavedShots(device.supabase, distanceId, ["1-1:10"]);
    await expectOpCounts(page, roundId, { acked: 1, unsent: 0 });

    // オフラインで次のマスに点数を記録し、端末に保存されたことを確かめて、アプリを閉じる。
    const context = page.context();
    await context.setOffline(true);
    // 1本目の記録で指すマスが次へ進み、テンキーが落ち着いてから押す。進む前に押すと、押した点数がマスに入らない。
    await expectPointedCell(page, 1, 1, 2);
    await expectKeypadSettled(page);
    await page.getByTestId("score-button-9").click();
    await expectCells(page, 1, 1, ["10", "9", null]);
    await expectOpCounts(page, roundId, { acked: 1, unsent: 1 });
    await page.close();

    // サーバーを戻して同期の世代を置き、開き直すと、戻した内容と未送信の点数だけが表示される。
    await rewindRound(roundId, "同期テスト");
    await placeSyncGeneration();
    await context.setOffline(false);
    const reopened = await context.newPage();
    await openRound(reopened);
    await expect(roundName(reopened)).toContainText("同期テスト");
    await expectCells(reopened, 1, 1, [null, "9", null]);

    // 未送信の点数がサーバーに保存され、読み込み直しても同じ内容が表示される。
    await expectSavedShots(device.supabase, distanceId, ["1-2:9"]);
    await expectNoUnackedOps(reopened, roundId);
    await reloadRound(reopened);
    await expect(roundName(reopened)).toContainText("同期テスト");
    await expectCells(reopened, 1, 1, [null, "9", null]);
  });
  test("書き戻しで所有者の射手の番号が外れ矢が論理削除されたサーバーは、より高いrevisionを持つ端末が同期の世代が変わった後に開くと、番号と矢の削除を反映し、未送信の点数を保存する", async ({
    page,
  }) => {
    // 別の利用者を射手の番号2の所有者にし、番号2の矢を3回記録して、端末にrevision 3のベースを持たせる。
    const other = `${uniqueName("writeback")}@example.com`;
    await createConfirmedUser({ email: other });
    const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
    const [distanceId] = await getDistanceIds(device.supabase, roundId);
    const { otherId, authorId } = await withLocalDb(async (client) => {
      const { rows } = await client.query<{ email: string; id: string }>(
        "select email, id from auth.users where email = any($1)",
        [[other, getSharedEmail()]],
      );
      const id = (email: string) => {
        const row = rows.find((r) => r.email === email);
        if (!row) throw new Error(`利用者がいません: ${email}`);
        return row.id;
      };
      return { otherId: id(other), authorId: id(getSharedEmail()) };
    });
    await addOwner({ roundId, userId: otherId, shooterNumber: 2 });
    for (const [scoreStr, scoreInt] of [
      ["8", 8],
      ["9", 9],
      ["7", 7],
    ] as const) {
      await recordShotAs(
        device.supabase,
        { distanceId, endNumber: 1, shotNumber: 1 },
        { scoreStr, scoreInt, shooterNumber: 2 },
      );
    }
    await openRound(page);
    await expectCells(page, 1, 1, ["7", null, null]);
    await expect
      .poll(
        async () =>
          (await storedBaseSummary(page, roundId))?.ownerNumbers[otherId],
      )
      .toBe(2);
    expect((await storedBaseSummary(page, roundId))?.shotRevisions).toContain(
      3,
    );

    // オフラインで別のマスに点数を記録し、端末に保存されたことを確かめて、アプリを閉じる。
    const context = page.context();
    await context.setOffline(true);
    await cell(page, 1, 1, 2).click();
    await page.getByTestId("score-button-9").click();
    // 2人の射手の記録があるため、マスは点数とともに記録した射手の番号を示す。
    await expectCells(page, 1, 1, [
      { score: "7", shooter: 2 },
      { score: "9", shooter: 1 },
      null,
    ]);
    await expectOpCounts(page, roundId, { acked: 0, unsent: 1 });
    await page.close();

    // サーバーを書き戻しの後の状態にする。所有者は残って射手の番号が外れ、番号の変更の履歴が足される。矢は論理削除でrevision 2になり、矢の履歴はその1行だけになる。
    await withLocalDb(async (client) => {
      await client.query("begin");
      await client.query("delete from public.shot_events where round_id = $1", [
        roundId,
      ]);
      await client.query(
        `update public.shots set disabled_at = now(), revision = 2
         where round_id = $1 and shooter_number = 2`,
        [roundId],
      );
      await client.query(
        `insert into public.shot_events (event_id, distance_id, type, author_id, revision,
           end_number, shot_number, round_id, shooter_number, set_fields)
         values (gen_random_uuid(), $2, 'CLEARED', $3, 2, 1, 1, $1, 2, null)`,
        [roundId, distanceId, authorId],
      );
      await client.query(
        "update public.round_owners set shooter_number = null where round_id = $1 and user_id = $2",
        [roundId, otherId],
      );
      // 書き戻しの履歴の操作者は、匿名化先の利用者である。
      await client.query(
        `insert into public.round_owner_events (round_id, user_id, author_id, type, shooter_number)
         values ($1, $2, '00000000-0000-4000-8000-000000000001', 'NUMBER_CHANGED', null)`,
        [roundId, otherId],
      );
      await client.query("commit");
    });
    await placeSyncGeneration();

    // 開き直すと、論理削除された矢が消え、未送信の点数だけが表示される。
    await context.setOffline(false);
    const reopened = await context.newPage();
    await openRound(reopened);
    await expectCells(reopened, 1, 1, [null, "9", null]);
    await expectSavedShots(device.supabase, distanceId, ["1-2:9"]);
    await expectNoUnackedOps(reopened, roundId);

    // 端末のベースは、所有者を残して射手の番号を外し、書き戻しの後のrevision 2を持ち、revision 3を残さない。
    await expect
      .poll(
        async () => (await storedBaseSummary(reopened, roundId))?.ownerNumbers,
      )
      .toMatchObject({ [otherId]: null });
    const stored = await storedBaseSummary(reopened, roundId);
    expect(stored?.shotRevisions).toContain(2);
    expect(stored?.shotRevisions).not.toContain(3);
    await reloadRound(reopened);
    await expectCells(reopened, 1, 1, [null, "9", null]);
  });
});

type OwnedRound = { id: string; name: string; status: string };

// 端末の保持の一括の取得(owned_rounds)の要求を、送った順に集める。画面の通信は同じオリジンの中継を通るため、パスの末尾で見分ける。
function collectOwnedRoundReads(context: BrowserContext) {
  const reads: {
    url: string;
    pIds: string[] | null;
    filter: URLSearchParams;
    rows: Promise<OwnedRound[]>;
  }[] = [];
  context.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (!pathname.endsWith("/rest/v1/rpc/owned_rounds")) return;
    const pIds = searchParams.get("p_ids");
    reads.push({
      url: request.url(),
      pIds: pIds === null ? null : idsIn(pIds),
      filter: searchParams,
      rows: request.response().then(async (response) => {
        if (!response?.ok())
          throw new Error(`owned_rounds failed: ${response?.status()}`);
        return (await response.json()) as OwnedRound[];
      }),
    });
    // 画面を閉じて読めなくなった、検証に使わない要求の失敗は、未処理にしない。
    reads.at(-1)?.rows.catch(() => {});
  });
  return reads;
}

function idsIn(text: string): string[] {
  return text.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [];
}

// 入力中のラウンドを主端末に保持させ、主端末が取得しない間に、別端末で全て完了にして入力中を1件作り、主端末でホームを開き直す。
// withUnheldなら、別端末で、主端末が保持していない完了のラウンドも作る。
async function refetchAfterOtherDeviceCompletes(
  page: Page,
  count: number,
  { withUnheld = false } = {},
) {
  const credentials: Credentials = await signInFreshUser(page, "e2e-sync-held");
  const suffix = randomUUID().slice(0, 8);
  const held = await createRoundFixture(credentials, async (fixture) => {
    const rounds: { id: string; name: string }[] = [];
    for (let i = 1; i <= count; i++) {
      const name = `保持-${suffix}-${i}`;
      rounds.push({ id: await fixture.addRound(name, "2026-08-24"), name });
    }
    return rounds;
  });

  // ホームを開き、対象の全てのラウンドを端末の保存に持たせる。
  await page.goto("/rounds");
  // ベースは1件ずつ保存され、件数に比例して時間がかかるため(101件で数秒)、上限をexpectの既定より延ばす。
  await expectRoundBasesFetched(page, {
    roundIds: held.map((round) => round.id),
    timeout: 15_000,
  });

  // 主端末をアプリの外へ移し、別端末で対象を完了にして、入力中のラウンドを作る。
  await page.goto("about:blank");
  const { supabase } = await openOtherDevice(
    credentials.email,
    credentials.password,
  );
  for (const round of held) {
    await updateRound(supabase, round.id, { status: "completed" });
  }
  const addedName = `追加-${suffix}`;
  const addedId = await createRoundFixture(credentials, async (fixture) => {
    const id = await fixture.addRound(addedName, "2026-08-25");
    if (withUnheld)
      await fixture.addRound(`保持外-${suffix}`, "2026-08-23", {
        completed: true,
      });
    return id;
  });

  // ホームを開き直し、取得の反映で、追加の入力中だけが残ることを確かめる。
  const reads = collectOwnedRoundReads(page.context());
  await page.goto("/rounds");
  await expect(page.getByText(addedName)).toHaveCount(1);
  await expect(page.getByText(`保持-${suffix}-`)).toHaveCount(0);

  const added = { id: addedId, name: addedName };
  return { held, added, reads };
}

function summaries(rows: OwnedRound[]) {
  return rows.map((row) => `${row.id} ${row.name} ${row.status}`).sort();
}

function expectedSummaries(
  held: { id: string; name: string }[],
  added: { id: string; name: string },
) {
  return summaries([
    ...held.map((round) => ({ ...round, status: "completed" })),
    { ...added, status: "in_progress" },
  ]);
}

test.describe("端末が保持するラウンドの取り直し", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("入力中のラウンドを保持した端末が取得しない間に、別端末がそれを完了にして新しいラウンドを始めると、開き直したホームには新しいラウンドだけが表示される", async ({
    page,
  }) => {
    const { held, added, reads } = await refetchAfterOtherDeviceCompletes(
      page,
      1,
    );

    const first = reads.find((read) => read.pIds === null);
    expect(idsIn(first?.filter.get("or") ?? "")).toEqual([held[0].id]);
    expect(summaries((await first?.rows) ?? [])).toEqual(
      expectedSummaries(held, added),
    );
  });

  test("入力中の101件を保持した端末が取得しない間に、別端末が全て完了にして新しいラウンドを始めると、分かれた取得の短いURLの応答に保持の全件と新しいラウンドだけが1回ずつ含まれ、ホームには新しいラウンドだけが表示される", async ({
    page,
  }) => {
    // 101件の作成と完了の準備が長いため。
    test.slow();

    const { held, added, reads } = await refetchAfterOtherDeviceCompletes(
      page,
      101,
      { withUnheld: true },
    );

    const heldIds = held.map((round) => round.id);
    const first = reads.find((read) => read.pIds === null);
    const listed = idsIn(first?.filter.get("or") ?? "");
    expect(listed).toHaveLength(50);
    expect(heldIds).toEqual(expect.arrayContaining(listed));
    const rest = heldIds.filter((id) => !listed.includes(id));
    // 別の契機の取得が重なっても対になるよう、順番でなくIDの内容で続きの要求を選び、同じ内容は1つに数える。
    const followUps = [
      ...new Map(
        reads
          .filter((read) => read.pIds?.every((id) => rest.includes(id)))
          .map((read) => [read.pIds?.join(), read]),
      ).values(),
    ];
    expect(followUps.map((read) => read.pIds?.length).sort()).toEqual([1, 50]);
    expect(followUps.flatMap((read) => read.pIds ?? []).sort()).toEqual(
      [...rest].sort(),
    );
    for (const read of followUps) {
      expect(read.filter.get("disabled_at")).toBe("is.null");
      expect(read.filter.get("status")).toBe("neq.in_progress");
      expect(read.filter.has("id")).toBe(false);
    }
    const requests = first ? [first, ...followUps] : followUps;
    for (const read of requests) {
      // 3755バイトは、ゲートウェイが通すことを確かめた長さ。URLはASCIIのため、文字数がバイト数。
      expect(read.url.length, read.url).toBeLessThan(3755);
    }
    const responses = await Promise.all(requests.map((read) => read.rows));
    expect(summaries(responses.flat())).toEqual(expectedSummaries(held, added));
  });
});
