import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { legalVersionsOnDiskOf } from "@/legal/legal-test-helpers";
import {
  privacyVersionPath,
  SETTINGS_CONTACT_HASH,
  SIGN_IN_PATH,
  TERMS_PATH,
} from "@/routes";
import { expect, test } from "../fixtures";
import { CASE_USER_STATE_PATH, waitForHydration } from "../helpers/auth";
import { openHomeThenSettings, settingsPanel } from "../helpers/settings";

const contactText = translatorFor("contact");
const introductionText = translatorFor("introduction");
const settingsText = translatorFor("settings");
const sharedText = translatorFor("shared");

// 公式メールのアドレスは、要求が定める値。
const BUG_REPORT = contactText("bugAction");
const FEATURE_REQUEST = contactText("requestAction");
const SUPPORT_EMAIL = "support@aims-archery.com";

// 公開画面のフッターの「お問い合わせ」。宛先だけを公式メールとするmailtoのリンクで、押しても遷移先を確かめられないため、hrefで確かめる。
async function expectFooterContactLink(page: Page) {
  await expect(
    page
      .getByRole("contentinfo")
      .getByRole("link", { name: contactText("footerLink") }),
  ).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
}

test.describe("未認証", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("サインイン画面のAIMSロゴを押すと紹介画面へ移り、フッターに「お問い合わせ」のリンクがある", async ({
    page,
  }) => {
    // サインイン画面を開き、AIMSロゴで紹介画面へ戻る。
    await page.goto(SIGN_IN_PATH);
    await waitForHydration(page);
    await page
      .getByRole("banner")
      .getByRole("link", { name: sharedText("logoAlt") })
      .click();
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole("heading", { name: introductionText("catch") }),
    ).toBeVisible();
    await expectFooterContactLink(page);
  });

  test("利用規約の画面と、プライバシーポリシーの版指定の画面のフッターに、同じ「お問い合わせ」のリンクがある", async ({
    page,
  }) => {
    // 利用規約の画面のフッターを確かめる。
    await page.goto(TERMS_PATH);
    await waitForHydration(page);
    await expectFooterContactLink(page);

    // プライバシーポリシーの版指定の画面でも、同じリンクがある。
    const [version] = await legalVersionsOnDiskOf("privacy");
    await page.goto(privacyVersionPath(version));
    await waitForHydration(page);
    await expectFooterContactLink(page);
  });
});

test.describe("認証済み", () => {
  test.use({ storageState: CASE_USER_STATE_PATH });

  test("設定の分類「お問い合わせ」を選ぶと、URLが#settings/contactになり、「不具合報告」と「改善要望」の2つの操作が表示される", async ({
    page,
  }) => {
    // ホームで設定を開き、分類「お問い合わせ」を選ぶ。
    await openHomeThenSettings(page);
    await settingsPanel(page)
      .getByRole("link", { name: settingsText("contactTitle"), exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`${SETTINGS_CONTACT_HASH}$`));
    await expect(
      settingsPanel(page).getByRole("button", { name: BUG_REPORT }),
    ).toBeVisible();
    await expect(
      settingsPanel(page).getByRole("button", { name: FEATURE_REQUEST }),
    ).toBeVisible();
  });
});
