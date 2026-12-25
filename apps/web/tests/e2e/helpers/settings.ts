import { expect, type Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_PATH, SETTINGS_ACCOUNT_HASH } from "@/routes";
import { waitForHydration } from "./auth";

const navigationText = translatorFor("navigation");
const settingsText = translatorFor("settings");

// 設定パネル。名前は「設定」の対話の領域である。
export function settingsPanel(page: Page) {
  return page.getByRole("dialog", { name: settingsText("title") });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 分類「アカウント」のユーザー名の行。名前と「変更」を持つリンク。
export function userNameRow(page: Page) {
  return settingsPanel(page).getByRole("link", {
    name: new RegExp(
      `^${escapeRegExp(translatorFor("profile")("userName"))}.*${escapeRegExp(settingsText("userNameChange"))}$`,
    ),
  });
}

// 項目の画面「ユーザー名」の入力欄。
export function userNameField(page: Page) {
  return settingsPanel(page).getByRole("textbox", {
    name: translatorFor("profile")("userName"),
  });
}

// ホーム(水和の後)で「設定」項目を押して、設定パネルを分類「アカウント」で開く。
export async function openHomeThenSettings(page: Page) {
  await page.goto("/rounds");
  await waitForHydration(page);
  await openSettingsByItem(page);
}

export async function openSettingsByItem(page: Page) {
  await page
    .getByRole("link", {
      name: navigationText("leftPanelSettings"),
      exact: true,
    })
    .click();
  await expect(settingsPanel(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));
}

// パネルの閉じる操作。
export function closeButton(page: Page) {
  return settingsPanel(page).getByRole("button", {
    name: settingsText("close"),
  });
}

// 分類の一覧の「アカウント」。
export function accountCategory(page: Page) {
  return settingsPanel(page).getByRole("link", {
    name: settingsText("accountTitle"),
    exact: true,
  });
}

// 背景のホームの現在地の見出し。背景がホームであることの目印に使う。
export function homeHeading(page: Page) {
  return page.getByRole("heading", {
    level: 1,
    name: translatorFor("rounds")("homeTitle"),
  });
}

// 設定パネルはハッシュを読む水和の後にだけ描かれるため、見えれば操作できる。
export async function openSettingsAt(page: Page, hash: string) {
  await page.goto(`${ROUNDS_PATH}${hash}`);
  await expect(settingsPanel(page)).toBeVisible();
}

// 項目の画面のヘッダーの戻る。
export function panelBackButton(page: Page) {
  return settingsPanel(page)
    .locator("header")
    .getByRole("button", { name: translatorFor("auth")("back") });
}

// 分類「アカウント」の表示であることを確かめる(URLのハッシュと、サインアウトの行)。
export async function expectAccountCategory(page: Page) {
  await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));
  await expect(
    settingsPanel(page).getByRole("button", {
      name: translatorFor("auth")("signOut"),
    }),
  ).toBeVisible();
}
