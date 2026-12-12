import { expect, type Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";

const roundsText = translatorFor("rounds");
const sharedText = translatorFor("shared");

// ラウンド詳細のヘッダーのラウンド名(表示のボタン)。
export function roundName(page: Page) {
  return page.getByTestId("round-name-display");
}

// ヘッダーのラウンド名を押して開くダイアログで、新しい名前を保存する。ダイアログが閉じたことの確認で終わる。
export async function editRoundName(page: Page, name: string) {
  await roundName(page).click();
  const dialog = page.getByRole("dialog", {
    name: roundsText("editRoundName"),
  });
  await dialog
    .getByRole("textbox", { name: roundsText("roundName") })
    .fill(name);
  await dialog
    .getByRole("button", { name: sharedText("nameSave"), exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
}

// 種別・弓種などのドロップダウンを開いて、名前で選択肢を選ぶ。
export async function chooseOption(
  page: Page,
  testId: string,
  optionName: string,
) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
}
