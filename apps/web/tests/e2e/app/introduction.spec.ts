import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { CASE_USER_STATE_PATH } from "../helpers/auth";
import { expectCurrentLegalDocument, LEGAL_KINDS } from "../helpers/legal";
import { homeHeading } from "../helpers/settings";

const authText = translatorFor("auth");
const introductionText = translatorFor("introduction");
const legalText = translatorFor("legal");

// 「記録を始める」は、キャッチの下(先頭)と本文の末尾(末尾)の2か所にある。
function startLinks(page: Page) {
  return page
    .getByRole("main")
    .getByRole("link", { name: introductionText("startButton") });
}

function catchHeading(page: Page) {
  return page.getByRole("heading", {
    level: 1,
    name: introductionText("catch"),
  });
}

// 引数を取らない文言のキー。
type IntroKey = Exclude<
  Parameters<typeof introductionText>[0],
  "introCardDetailsLabel"
>;

// 紹介の項目(見出しで特定する1件)の、見出し・本文と詳細。
function introItem(
  page: Page,
  titleKey: IntroKey,
  bodyKey: IntroKey,
  detailKeys: IntroKey[],
) {
  const name = introductionText(titleKey);
  const article = page.getByRole("article").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
  return {
    heading: article.getByRole("heading", { level: 2, name }),
    body: article.getByText(introductionText(bodyKey), { exact: true }),
    summary: article.locator("summary"),
    lines: article.getByRole("listitem", { includeHidden: true }),
    detailTexts: detailKeys.map((key) => introductionText(key)),
  };
}

async function expectSignInScreen(page: Page) {
  await expect(page).toHaveURL(/\/signin$/);
  await expect(
    page.getByRole("button", { name: authText("emailContinue") }),
  ).toBeVisible();
}

async function expectHomeScreen(page: Page) {
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(homeHeading(page)).toBeVisible();
}

test.describe("紹介画面(未認証)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("紹介画面を開くと、先頭の「記録を始める」を押して、サインイン画面へ移動する", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(catchHeading(page)).toBeVisible();

    await startLinks(page).first().click();

    await expectSignInScreen(page);
  });

  for (const kind of LEGAL_KINDS) {
    test(`紹介画面のフッターの「${legalText(kind)}」を押すと、同じタブでその現行版が表示される`, async ({
      page,
    }) => {
      await page.goto("/");
      await expect(catchHeading(page)).toBeVisible();

      await page
        .getByRole("contentinfo")
        .getByRole("link", { name: legalText(kind), exact: true })
        .click();

      await expectCurrentLegalDocument(page, kind);
    });
  }
});

test.describe("紹介画面(未認証・JavaScriptを実行しない)", () => {
  test.use({
    storageState: { cookies: [], origins: [] },
    javaScriptEnabled: false,
  });

  test("JavaScriptを実行せずに紹介画面を開くと、共同記録・チーム共有・CSVの紹介が読め、詳細を開いて閉じられる", async ({
    page,
  }) => {
    const teamRecord = introItem(page, "teamRecordTitle", "teamRecordBody", [
      "teamRecordDetail1",
      "teamRecordDetail2",
      "teamRecordDetail3",
      "teamRecordDetail4",
      "teamRecordDetail5",
    ]);
    const teamShare = introItem(page, "teamShareTitle", "teamShareBody", [
      "teamShareDetail1",
      "teamShareDetail2",
      "teamShareDetail3",
    ]);
    const csv = introItem(page, "csvTitle", "csvBody", [
      "csvDetail1",
      "csvDetail2",
    ]);

    // 紹介画面を開き、見出しと本文を読む。詳細は閉じている。
    await page.goto("/");
    for (const item of [teamRecord, teamShare, csv]) {
      await expect(item.heading).toBeVisible();
      await expect(item.body).toBeVisible();
      await expect(item.lines).toHaveText(item.detailTexts);
      await expect(item.lines.filter({ visible: true })).toHaveCount(0);
    }

    // チームで記録する項目の詳細を押して開き、行を読む。
    await teamRecord.summary.click();
    await expect(teamRecord.lines.filter({ visible: true })).toHaveText(
      teamRecord.detailTexts,
    );

    // もう一度押して、詳細を閉じる。
    await teamRecord.summary.click();
    await expect(teamRecord.lines.filter({ visible: true })).toHaveCount(0);

    // チームで共有する項目の詳細を、キーボードで開いて行を読む。
    await teamShare.summary.press("Enter");
    await expect(teamShare.lines.filter({ visible: true })).toHaveText(
      teamShare.detailTexts,
    );
  });
});

test.describe("紹介画面(認証済み)", () => {
  test.use({ storageState: CASE_USER_STATE_PATH });

  test("紹介画面のまま表示され、先頭の「記録を始める」を押すと、ホームへ移動する", async ({
    page,
  }) => {
    // 紹介画面を開き、移動せずに表示されることを確かめる。
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(catchHeading(page)).toBeVisible();

    // 先頭の「記録を始める」を押して、ホームへ進む。
    await startLinks(page).first().click();
    await expectHomeScreen(page);
  });
});
