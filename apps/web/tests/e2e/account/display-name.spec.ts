import { translatorFor } from "@/i18n/translator-test-helpers";
import { CHANGE_USER_NAME_HASH, SETTINGS_ACCOUNT_HASH } from "@/routes";
import { expect, test } from "../fixtures";
import { waitForHydration } from "../helpers/auth";
import { createPreparedUser } from "../helpers/round-fixtures";
import {
  openSettingsByItem,
  userNameField,
  userNameRow,
} from "../helpers/settings";
import { nameUser } from "../helpers/teams";

const sharedText = translatorFor("shared");

test.use({ storageState: { cookies: [], origins: [] } });

test("名前を決めた利用者が設定のアカウント最上部のユーザー名の行から項目の画面を開いて名前を変えて保存すると、分類へ戻って行に新しい名前が表示され、再読み込みしても新しい名前である", async ({
  page,
}) => {
  const user = await createPreparedUser(page, "e2e-account-rename-user");
  await nameUser(user, "佐藤");
  await page.goto("/rounds");
  await waitForHydration(page);

  // 設定を開き、ユーザー名の行に決めた名前が表示されていることを確かめる。
  await openSettingsByItem(page);
  await expect(userNameRow(page)).toContainText("佐藤");

  // 行を押して項目の画面へ進み、欄を新しい名前に変えて保存する。
  await userNameRow(page).click();
  await expect(page).toHaveURL(new RegExp(`${CHANGE_USER_NAME_HASH}$`));
  await expect(userNameField(page)).toHaveValue("佐藤");
  await userNameField(page).fill("鈴木");
  await page
    .getByRole("button", { name: sharedText("nameSave"), exact: true })
    .click();

  // 分類へ戻り、行に新しい名前が表示される。
  await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));
  await expect(userNameRow(page)).toContainText("鈴木");

  // 再読み込みしても新しい名前である(DBに保存されている)。
  await page.reload();
  await expect(userNameRow(page)).toContainText("鈴木");
});
