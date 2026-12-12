import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  CHANGE_EMAIL_HASH,
  ROUNDS_PATH,
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_LEGAL_HASH,
} from "@/routes";
import { expect, test } from "../fixtures";
import { CASE_USER_STATE_PATH, waitForHydration } from "../helpers/auth";
import { expectCurrentLegalDocument, LEGAL_KINDS } from "../helpers/legal";
import {
  accountCategory,
  closeButton,
  homeHeading,
  openHomeThenSettings,
  openSettingsByItem,
  settingsPanel,
} from "../helpers/settings";

const authText = translatorFor("auth");
const legalText = translatorFor("legal");
const settingsText = translatorFor("settings");

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function signOutButton(page: Page) {
  return settingsPanel(page).getByRole("button", { name: authText("signOut") });
}

async function openHome(page: Page) {
  await page.goto(ROUNDS_PATH);
  await waitForHydration(page);
}

// パネルを閉じて、背景の画面(ホーム)が表示され、ハッシュが外れていることを確かめる。
async function expectClosedOnHome(page: Page) {
  await expect(settingsPanel(page)).toBeHidden();
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(homeHeading(page)).toBeVisible();
}

test.describe("認証済み", () => {
  test.use({ storageState: CASE_USER_STATE_PATH });

  test.describe("開く", () => {
    test("ホームで「設定」項目を押すと、その上に「設定」の対話が開き、分類「アカウント」が選ばれ、URLが#settings/accountになる。背景の画面は読み込み直されず、閉じると開く前の画面が表示される", async ({
      page,
    }) => {
      // ホームを開き、背景の画面に目印を置き、文書とRSCの再取得を数え始める。
      await openHome(page);
      await page.evaluate(() => {
        (window as unknown as { e2eMarker: string }).e2eMarker = "kept";
      });
      const reloads: string[] = [];
      page.on("request", (request) => {
        // リンクの先読み(next-router-prefetch)は、画面の再取得ではない。
        const prefetch = "next-router-prefetch" in request.headers();
        const refetch = request.url().includes("_rsc=") && !prefetch;
        if (request.isNavigationRequest() || refetch)
          reloads.push(request.url());
      });

      // 「設定」項目を押して、設定パネルを開く。
      await openSettingsByItem(page);
      await expect(accountCategory(page)).toHaveAttribute(
        "aria-current",
        "page",
      );

      // 閉じて、開く前の画面が目印を保ったまま表示される。
      await closeButton(page).click();
      await expectClosedOnHome(page);
      expect(
        await page.evaluate(
          () => (window as unknown as { e2eMarker?: string }).e2eMarker,
        ),
      ).toBe("kept");
      expect(reloads).toEqual([]);
    });

    test("項目の画面で再読み込みしてから閉じると、開く前の画面に戻り、ブラウザの戻るで設定は開かない", async ({
      page,
    }) => {
      await openHomeThenSettings(page);
      await settingsPanel(page)
        .getByRole("link", {
          name: new RegExp(
            `^${escapeRegExp(settingsText("emailRow"))}.*${escapeRegExp(settingsText("emailChange"))}$`,
          ),
        })
        .click();
      await expect(page).toHaveURL(new RegExp(`${CHANGE_EMAIL_HASH}$`));
      await page.reload();
      await expect(settingsPanel(page)).toBeVisible();

      await closeButton(page).click();
      await expectClosedOnHome(page);
      await page.goBack();

      await expect(page).not.toHaveURL(/#settings/);
      await expect(settingsPanel(page)).toHaveCount(0);
    });
  });

  test.describe("中を使う", () => {
    test("項目の画面で分類の一覧の「アカウント」を押すと、分類の表示へ移り、URLが#settings/accountになる", async ({
      page,
    }) => {
      await openHomeThenSettings(page);
      await settingsPanel(page)
        .getByRole("link", {
          name: new RegExp(
            `^${escapeRegExp(settingsText("emailRow"))}.*${escapeRegExp(settingsText("emailChange"))}$`,
          ),
        })
        .click();
      await expect(page).toHaveURL(new RegExp(`${CHANGE_EMAIL_HASH}$`));

      await accountCategory(page).click();

      await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));
      await expect(signOutButton(page)).toBeVisible();
    });
  });

  test.describe("分類「規約」", () => {
    for (const kind of LEGAL_KINDS) {
      test(`分類「規約」の「${legalText(kind)}」を押すと、別のタブでその現行版が表示され、設定パネルが残る`, async ({
        page,
      }) => {
        // 設定パネルを開いて分類「規約」を選び、その表示へ進む。
        await openHomeThenSettings(page);
        await settingsPanel(page)
          .getByRole("link", { name: settingsText("legalTitle"), exact: true })
          .click();
        await expect(page).toHaveURL(new RegExp(`${SETTINGS_LEGAL_HASH}$`));

        // 文書へのリンクを押して、新しいタブでその文書の現行版の画面を開く。
        const popupOpened = page.waitForEvent("popup");
        await settingsPanel(page)
          .getByRole("link", { name: legalText(kind), exact: true })
          .click();
        await expectCurrentLegalDocument(await popupOpened, kind);

        // 元のタブには、分類「規約」を開いた設定パネルが残っている。
        await expect(page).toHaveURL(new RegExp(`${SETTINGS_LEGAL_HASH}$`));
        await expect(
          settingsPanel(page).getByRole("link", {
            name: legalText(kind),
            exact: true,
          }),
        ).toBeVisible();
      });
    }
  });
});
