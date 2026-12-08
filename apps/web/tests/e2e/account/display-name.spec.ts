import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { createPreparedUser } from "../helpers/round-fixtures";
import { nameUser } from "../helpers/teams";

const t = translatorFor("teams");

test.use({ storageState: { cookies: [], origins: [] } });

// ユーザー名の編集のボタンは、名前を見える文字に持つ。
const userNameButton = (page: Page, name: string) =>
  page
    .getByRole("button", { name: t("userNameEdit"), exact: true })
    .filter({ hasText: name });
const teamHeading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });

test("名前を決めた利用者が一覧でユーザー名を押して変え、入力欄の外を押すと、新しい名前が表示され、再読み込みしても新しい名前である", async ({
  page,
}) => {
  const user = await createPreparedUser(page, "e2e-team-rename-user");
  await nameUser(user, "佐藤");
  await page.goto("/teams");

  // 名前を押して入力欄で変え、入力欄の外(見出し)を押して確定する。
  await userNameButton(page, "佐藤").click();
  await page.getByRole("textbox", { name: t("userName") }).fill("鈴木");
  await teamHeading(page, t("title")).click();
  await expect(userNameButton(page, "鈴木")).toBeVisible();

  // 再読み込みしても新しい名前である(DBに保存されている)。
  await page.reload();
  await expect(userNameButton(page, "鈴木")).toBeVisible();
});
