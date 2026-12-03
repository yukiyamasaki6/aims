import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect } from "../fixtures";

const roundsText = translatorFor("rounds");

// 右上のフィルターのアイコンを押して、パネルを開く。
export async function openFilter(page: Page) {
  await page.getByTestId("history-controls-toggle").click();
  await expect(page.getByTestId("history-controls")).toBeVisible();
}

// 検索を押す。縦長では検索で閉じ、横長では開いたままのため、ヘッダーのフィルターで閉じて、パネルが閉じるまで待つ。
export async function applyFilter(page: Page) {
  const size = page.viewportSize();
  const landscape = size !== null && size.width > size.height;
  await page
    .getByTestId("history-controls-apply")
    .filter({ visible: true })
    .click();
  if (landscape) await page.getByTestId("history-controls-toggle").click();
  await expect(
    page.getByRole("region", { name: roundsText("historyFilterTitle") }),
  ).toBeHidden();
}

// 「チーム」欄で、所属するチームを選ぶ。選ぶとユーザー欄は全員が選ばれた状態になる。
export async function chooseTeam(page: Page, teamName: string) {
  await page.getByTestId("history-filter-team").click();
  await page.getByRole("option", { name: teamName, exact: true }).click();
}

// パネルを開いて、チームを選んで検索する。
export async function searchWithTeam(page: Page, teamName: string) {
  await openFilter(page);
  await chooseTeam(page, teamName);
  await applyFilter(page);
}
