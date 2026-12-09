import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "./fixtures";
import { SHARED_AUTH_STATE_PATH, waitForHydration } from "./helpers/auth";

const introductionText = translatorFor("introduction");
const navigationText = translatorFor("navigation");
const roundsText = translatorFor("rounds");
const teamsText = translatorFor("teams");

test.use({ storageState: SHARED_AUTH_STATE_PATH });

test("ラウンドの開始画面でレフトパネルのAIMSロゴを押すと、紹介画面へ移動する", async ({
  page,
}) => {
  await page.goto("/rounds/new");
  await waitForHydration(page);

  await page.getByRole("link", { name: "AIMS" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: introductionText("catch") }),
  ).toBeVisible();
});

test("ラウンドの開始画面でレフトパネルのチームの項目を押すと、ユーザー名を決めていない利用者もチームの一覧へ移り、ユーザー名のプレースホルダーの編集欄が表示される", async ({
  page,
}) => {
  await page.goto("/rounds/new");
  await waitForHydration(page);

  await page
    .getByRole("link", { name: navigationText("leftPanelTeams") })
    .click();

  await expect(page).toHaveURL(/\/teams$/);
  await expect(
    page.getByRole("heading", { level: 1, name: teamsText("title") }),
  ).toBeVisible();
  // ケースの利用者はユーザー名を決めていないため、「未設定」の編集ボタンが表示され、設定の入力は表示されない。
  await expect(
    page.getByRole("button", {
      name: teamsText("userNamePlaceholder"),
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: teamsText("userName"), exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: teamsText("userNameStart"),
      exact: true,
    }),
  ).toHaveCount(0);
});

test("ラウンドの開始画面でレフトパネルのホームの項目を押すと、ホームへ移動する", async ({
  page,
}) => {
  await page.goto("/rounds/new");
  await waitForHydration(page);

  await page
    .getByRole("link", { name: navigationText("leftPanelHome") })
    .click();

  await expect(page).toHaveURL(/\/rounds$/);
  await expect(
    page.getByRole("heading", { level: 1, name: roundsText("homeTitle") }),
  ).toBeVisible();
});
