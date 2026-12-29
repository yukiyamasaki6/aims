import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  CASE_USER_STATE_PATH,
  getCaseUserEmail,
  waitForHydration,
} from "../helpers/auth";
import { createRound } from "../helpers/rounds";

const roundsText = translatorFor("rounds");

test.use({ storageState: CASE_USER_STATE_PATH });

test("記録の途中で分析に切り替えると書いた点数の分布が出て、再読み込みすると「記録」になり、ブラウザの戻るは詳細を開いた元の画面へ移る", async ({
  page,
}) => {
  const name = `分析-${Date.now()}`;
  await createRound({
    email: getCaseUserEmail(),
    name,
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  const view = (option: "record" | "analysis") =>
    page.getByRole("radio", { name: roundsText(`detailViewOption.${option}`) });
  const total = page.getByTestId("analysis-total");
  const arrows = (count: number) =>
    `${roundsText("analysisArrowCount")}${count}`;

  // ホームのカードから詳細を開き、点数を1本書く。
  await page.goto("/rounds");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await waitForHydration(page);
  await page.getByTestId("score-button-9").click();
  await expect(page.getByTestId("shot-cell-1-1-1")).toHaveText("9");

  // 分析に切り替えて、書いた点数の分布を見る。
  await view("analysis").click();
  await expect(total).toHaveText(arrows(1));

  // 記録へ戻って続きを書き、分析で数が増えたことを確かめる。
  await view("record").click();
  const sent = page.waitForResponse("**/rest/v1/rpc/record_shots");
  await page.getByTestId("score-button-8").click();
  await view("analysis").click();
  await expect(total).toHaveText(arrows(2));

  // 再読み込みすると「記録」で開く。
  expect((await sent).ok()).toBe(true);
  await page.reload();
  await waitForHydration(page);
  await expect(view("record")).toBeChecked();
  await expect(page.getByTestId("shot-cell-1-1-2")).toHaveText("8");

  // 分析を表示してブラウザの戻るを押すと、ホームへ移る。
  await view("analysis").click();
  await expect(total).toHaveText(arrows(2));

  // 分析条件の領域を開いて射順で絞り、「全」で戻す。
  await page
    .getByRole("button", { name: roundsText("analysisFilterTitle") })
    .click();
  await page.getByTestId("analysis-shot-number-2").click();
  await expect(total).toHaveText(arrows(1));
  await page.getByTestId("analysis-shot-number-all").click();
  await expect(total).toHaveText(arrows(2));

  await page.goBack();
  await expect(page).toHaveURL(/\/rounds$/);
});

test("幅375pxの詳細は、ヘッダーに入らない招待と「射手管理」を「…」に出し、広い画面ではアイコンで出す", async ({
  page,
}) => {
  const name = `ヘッダー-${Date.now()}`;
  await createRound({
    email: getCaseUserEmail(),
    name,
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  const invite = page.getByRole("button", { name: roundsText("invite") });
  const shooters = page.getByRole("button", {
    name: roundsText("shooterManage"),
    exact: true,
  });
  const preset = page.getByTestId("save-as-preset-trigger");
  const menu = page.getByTestId("round-menu-trigger");
  const item = (key: "inviteMenuItem" | "shooterManage") =>
    page.getByRole("menuitem", { name: roundsText(key) });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/rounds");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await waitForHydration(page);

  // 記録では招待だけがアイコンで、「射手管理」は「…」にある。
  await expect(invite).toBeVisible();
  await expect(shooters).toBeHidden();
  await menu.click();
  await expect(item("shooterManage")).toBeVisible();
  await expect(item("inviteMenuItem")).toBeHidden();
  await page.keyboard.press("Escape");

  // 分析では分析条件のボタンが加わり、両方が「…」にある。
  await page
    .getByRole("radio", { name: roundsText("detailViewOption.analysis") })
    .click();
  await expect(invite).toBeHidden();
  await expect(preset).toBeVisible();
  await menu.click();
  await expect(item("inviteMenuItem")).toBeVisible();
  await expect(item("shooterManage")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(item("inviteMenuItem")).toBeHidden();
  await expect(menu).toBeInViewport({ ratio: 1 });

  // 広い画面では両方がアイコンになる。
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(invite).toBeVisible();
  await expect(shooters).toBeVisible();
});
