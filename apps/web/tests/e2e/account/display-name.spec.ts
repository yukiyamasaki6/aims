import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { waitForHydration } from "../helpers/auth";
import { createPreparedUser } from "../helpers/round-fixtures";
import { nameUser } from "../helpers/teams";

const profileText = translatorFor("profile");
const sharedText = translatorFor("shared");

test.use({ storageState: { cookies: [], origins: [] } });

// ユーザー名の編集のボタンは、名前を見える文字と読み上げ名に持つ。
const userNameButton = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("名前を決めた利用者が一覧でユーザー名を押してダイアログで変え、保存すると、新しい名前が表示され、再読み込みしても新しい名前である", async ({
  page,
}) => {
  const user = await createPreparedUser(page, "e2e-team-rename-user");
  await nameUser(user, "佐藤");
  await page.goto("/teams");
  await waitForHydration(page);

  // 名前を押して開くダイアログで新しい名前を保存する。
  await userNameButton(page, "佐藤").click();
  await page
    .getByRole("textbox", { name: profileText("userName") })
    .fill("鈴木");
  await page
    .getByRole("button", { name: sharedText("nameSave"), exact: true })
    .click();
  await expect(userNameButton(page, "鈴木")).toBeVisible();

  // 再読み込みしても新しい名前である(DBに保存されている)。
  await page.reload();
  await expect(userNameButton(page, "鈴木")).toBeVisible();
});
