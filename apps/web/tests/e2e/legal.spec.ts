import { translatorFor } from "@/i18n/translator-test-helpers";
import { legalVersionsOnDiskOf } from "@/legal/legal-test-helpers";
import { SIGN_IN_PATH, TERMS_PATH } from "@/routes";
import { expect, test } from "./fixtures";
import { waitForHydration } from "./helpers/auth";
import {
  expectCurrentLegalDocument,
  expectLegalVersionShown,
  LEGAL_KINDS,
  LEGAL_PATHS,
} from "./helpers/legal";

const authText = translatorFor("auth");
const introductionText = translatorFor("introduction");
const legalText = translatorFor("legal");
const sharedText = translatorFor("shared");

const EMAIL = "consent@example.com";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("文書を読む", () => {
  for (const kind of LEGAL_KINDS) {
    test(`未サインインで${LEGAL_PATHS[kind]}/<最新の版>を開くと、その版の本文が表示される`, async ({
      page,
    }) => {
      const [version] = await legalVersionsOnDiskOf(kind);

      await page.goto(`${LEGAL_PATHS[kind]}/${version}`);

      await expectLegalVersionShown(page, version);
    });

    test(`${LEGAL_PATHS[kind]}/<存在しない版>を開くと、見つからない応答になる`, async ({
      page,
    }) => {
      const response = await page.goto(`${LEGAL_PATHS[kind]}/2000-01-01`);

      expect(response?.status()).toBe(404);
    });
  }

  test("文書の画面でヘッダーのロゴを押すと、紹介画面へ移る", async ({
    page,
  }) => {
    await page.goto(TERMS_PATH);

    await page
      .getByRole("banner")
      .getByRole("link", { name: sharedText("logoAlt") })
      .click();

    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole("heading", { name: introductionText("catch") }),
    ).toBeVisible();
  });
});

test.describe("サインインで同意を得る", () => {
  for (const kind of LEGAL_KINDS) {
    test(`サインイン画面の同意の文の「${legalText(kind)}」を押すと、別のタブでその現行版が表示され、サインインの入力が残る`, async ({
      page,
    }) => {
      // サインイン画面でメールアドレスを入力し、同意の文のリンクから、新しいタブで文書の現行版の画面を開く。
      await page.goto(SIGN_IN_PATH);
      await waitForHydration(page);
      const emailInput = page.getByPlaceholder(authText("emailPlaceholder"));
      await emailInput.fill(EMAIL);
      const popupOpened = page.waitForEvent("popup");
      await page
        .getByRole("link", { name: legalText(kind), exact: true })
        .click();
      await expectCurrentLegalDocument(await popupOpened, kind);

      // 元のタブには、入力したサインイン画面が残っている。
      await expect(page).toHaveURL(new RegExp(`${SIGN_IN_PATH}$`));
      await expect(emailInput).toHaveValue(EMAIL);
    });
  }
});
