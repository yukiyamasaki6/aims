import type { Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  CASE_USER_STATE_PATH,
  getCaseUserEmail,
  waitForHydration,
} from "../helpers/auth";
import { expectNoUnackedOps } from "../helpers/op-log";
import { getDistanceIds, openOtherDevice } from "../helpers/other-device";
import { createRound } from "../helpers/rounds";
import { cell, expectCells } from "../helpers/score-cells";
import {
  comeBackOnline,
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";

const roundsText = translatorFor("rounds");

test.use({ storageState: CASE_USER_STATE_PATH });

async function reloadRound(page: Page) {
  await page.reload();
  await waitForHydration(page);
}

// 数の欄に値を打ち直す。欄はフォーカスを受けると次の描画でカーソルを末尾へ動かすため、その後に打ち直す(先に打つと、全選択が畳まれて元の値の後ろに足される)。
async function fillCountField(page: Page, testId: string, value: string) {
  const field = page.getByTestId(testId);
  await field.focus();
  await field.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await field.fill(value);
}

// サーバーに保存された距離の入力方式と小計、有効な矢の本数。
async function savedDistance(supabase: SupabaseClient, distanceId: string) {
  const { data, error } = await supabase
    .from("distances")
    .select("mode, total")
    .eq("id", distanceId)
    .single();
  if (error) throw error;
  const { count, error: shotsError } = await supabase
    .from("shots")
    .select("distance_id", { count: "exact", head: true })
    .eq("distance_id", distanceId);
  if (shotsError) throw shotsError;
  return { mode: data.mode, total: data.total, shots: count };
}

// サーバーに保存された近射の射数。
async function savedArrowCount(supabase: SupabaseClient, roundId: string) {
  const { data, error } = await supabase
    .from("rounds")
    .select("arrow_count")
    .eq("id", roundId)
    .single();
  if (error) throw error;
  return data.arrow_count;
}

// 開始画面から近射を始め、作ったラウンドの詳細で射数の欄が出るまで進む。作ったラウンドのIDを返す。
async function startBlankBale(page: Page) {
  await page.goto("/rounds/new");
  await waitForHydration(page);
  await page.getByTestId("blank-bale-start-button").click();
  await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("arrow-count")).toHaveValue("0");
  const roundId = new URL(page.url()).pathname.split("/").pop();
  if (!roundId) throw new Error("Missing round id in URL.");
  return roundId;
}

test("矢を記録した距離で「小計のみ」をオンにすると、確認の後に矢の和が小計になり、小計を直すと再読み込みしても保たれ、ホームのカードと完了後の点数一覧に小計と合計点が出る", async ({
  page,
}) => {
  // 2つ目の距離に矢(10、9)を持つラウンドを開き、1つ目の距離に矢を3本(10、9、M)記録する。
  const name = `小計のみ-${Date.now()}`;
  const roundId = await createRound({
    email: getCaseUserEmail(),
    name,
    roundDate: "2026-08-24",
    distances: [
      { distance: 70, totalEnds: 12, arrowsPerEnd: 3 },
      { distance: 50, totalEnds: 12, arrowsPerEnd: 3 },
    ],
    shots: [
      {
        distanceIndex: 1,
        endNumber: 1,
        shotNumber: 1,
        scoreStr: "10",
        scoreInt: 10,
      },
      {
        distanceIndex: 1,
        endNumber: 1,
        shotNumber: 2,
        scoreStr: "9",
        scoreInt: 9,
      },
    ],
  });
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
  await expect(page.getByTestId("round-summary")).toBeVisible();
  await page.getByTestId("score-button-10").click();
  await page.getByTestId("score-button-9").click();
  await page.getByTestId("score-button-M").click();
  await expectCells(page, 1, 1, ["10", "9", "M"]);

  // 1つ目の距離で「小計のみ」をオンにし、確認で切り替えると、矢の和19が小計の欄に入り、マスが無くなる。
  await page.getByTestId("distance-subtotal-only-1").click();
  await expect(
    page.getByText(roundsText("modeSwitchToTotalTitle")),
  ).toBeVisible();
  await page
    .getByRole("button", { name: roundsText("modeSwitchConfirm") })
    .click();
  await expect(page.getByTestId("distance-total-1")).toHaveValue("19");
  await expect(cell(page, 1, 1, 1)).toHaveCount(0);

  // 小計の欄に300を打ってEnterを押し、送信の確定を待ってから再読み込みすると、小計と合計点が保たれ、矢は無い。
  await fillCountField(page, "distance-total-1", "300");
  await page.getByTestId("distance-total-1").press("Enter");
  await expect(page.getByTestId("round-summary")).toContainText(
    roundsText("roundTotal", { total: "319" }),
  );
  await expectNoUnackedOps(page, roundId);
  await reloadRound(page);
  await expect(page.getByTestId("distance-total-1")).toHaveValue("300");
  await expect(cell(page, 1, 1, 1)).toHaveCount(0);
  await expect(page.getByTestId("round-summary")).toContainText(
    roundsText("roundTotal", { total: "319" }),
  );
  const { supabase } = await openOtherDevice(getCaseUserEmail());
  const [distanceId] = await getDistanceIds(supabase, roundId);
  expect(await savedDistance(supabase, distanceId)).toEqual({
    mode: "total",
    total: 300,
    shots: 0,
  });

  // ホームへ戻ると、カードに距離ごとの小計(300、19)と合計点(319)が出る。
  await page.getByRole("link", { name: roundsText("back") }).click();
  await expect(page).toHaveURL(/\/rounds$/);
  const homeCard = page.getByRole("listitem").filter({ hasText: name });
  await expect(homeCard.getByText("300", { exact: true })).toBeVisible();
  await expect(homeCard.getByText("19", { exact: true })).toBeVisible();
  await expect(homeCard.getByText("319", { exact: true })).toBeVisible();

  // カードから詳細を開いて完了にし(2つ目の距離に空のマスがあるので確認する)、ホームへ戻る。
  await homeCard.getByRole("link").first().click();
  await expect(page).toHaveURL(`/rounds/${roundId}`);
  await waitForHydration(page);
  await page.getByTestId("complete-round-button").click();
  await page.getByTestId("confirm-dialog-confirm").click();
  await expect(page).toHaveURL(/\/rounds$/);

  // 点数一覧を開くと、完了したラウンドのカードに同じ小計と合計点が出る。
  await page.goto("/rounds/history");
  const historyCard = page.getByRole("listitem").filter({ hasText: name });
  await expect(historyCard.getByText("300", { exact: true })).toBeVisible();
  await expect(historyCard.getByText("19", { exact: true })).toBeVisible();
  await expect(historyCard.getByText("319", { exact: true })).toBeVisible();
});

test("開始画面から近射を始めて数えると、再読み込みしても射数が保たれ、ホームに射数が出て、確認なしで完了すると点数一覧に合計点なしで出る", async ({
  page,
}) => {
  // 開始画面から近射を始め、増減のボタンで数える(+6、+3、−1で8)。
  const roundId = await startBlankBale(page);
  await page.getByTestId("arrow-count-step-6").click();
  await page.getByTestId("arrow-count-step-3").click();
  await page.getByTestId("arrow-count-step--1").click();
  await expect(page.getByTestId("arrow-count")).toHaveValue("8");

  // 射数の欄に120を打ってEnterを押し、送信の確定を待ってから再読み込みすると、射数が保たれる。
  await fillCountField(page, "arrow-count", "120");
  await page.getByTestId("arrow-count").press("Enter");
  await expect(page.getByTestId("arrow-count")).toHaveValue("120");
  await expectNoUnackedOps(page, roundId);
  await reloadRound(page);
  await expect(page.getByTestId("arrow-count")).toHaveValue("120");

  // ホームへ戻ると、近射のカードに射数が出る。
  const arrowCountText = roundsText("arrowCountUnit", { count: "120" });
  await page.getByRole("link", { name: roundsText("back") }).click();
  await expect(page).toHaveURL(/\/rounds$/);
  const homeCard = page
    .getByRole("listitem")
    .filter({ hasText: arrowCountText });
  await expect(homeCard).toHaveCount(1);

  // カードから詳細を開いて完了にすると、確認を出さずにホームへ戻る。
  await homeCard.getByRole("link").first().click();
  await expect(page).toHaveURL(`/rounds/${roundId}`);
  await waitForHydration(page);
  await page.getByTestId("complete-round-button").click();
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByTestId("confirm-dialog-confirm")).toHaveCount(0);

  // 点数一覧を開くと、近射のカードに射数が出て、合計点(内部の値0)は出ない。
  await page.goto("/rounds/history");
  const historyCard = page
    .getByRole("listitem")
    .filter({ hasText: arrowCountText });
  await expect(historyCard).toHaveCount(1);
  await expect(historyCard.getByText("0", { exact: true })).toHaveCount(0);
});

test("オフラインで近射の射数を数え、オンラインに戻ると、最後に数えた射数が保存される", async ({
  page,
  context,
}) => {
  // オンラインで近射を始め、作成がサーバーに届いてから、オフラインにする。
  const roundId = await startBlankBale(page);
  await expectNoUnackedOps(page, roundId);
  await waitForServiceWorkerControl(page);
  await expect(page.getByTestId("arrow-count")).toHaveValue("0");
  await goOffline(context);

  // オフラインで増減のボタンを続けて押す(+1、+1、+1、+6で9)。
  await page.getByTestId("arrow-count-step-1").click();
  await page.getByTestId("arrow-count-step-1").click();
  await page.getByTestId("arrow-count-step-1").click();
  await page.getByTestId("arrow-count-step-6").click();
  await expect(page.getByTestId("arrow-count")).toHaveValue("9");

  // オンラインに戻り、送信の確定を待つと、サーバーの射数が最後に数えた9になり、再読み込みしても9が出る。
  await comeBackOnline(context, page);
  await expectNoUnackedOps(page, roundId);
  const { supabase } = await openOtherDevice(getCaseUserEmail());
  await expect
    .poll(() => savedArrowCount(supabase, roundId), { timeout: 15_000 })
    .toBe(9);
  await reloadRound(page);
  await expect(page.getByTestId("arrow-count")).toHaveValue("9");
});
