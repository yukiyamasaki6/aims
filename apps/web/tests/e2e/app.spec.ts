import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "./fixtures";
import { CASE_USER_STATE_PATH, waitForHydration } from "./helpers/auth";

const introductionText = translatorFor("introduction");

test.use({ storageState: CASE_USER_STATE_PATH });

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
