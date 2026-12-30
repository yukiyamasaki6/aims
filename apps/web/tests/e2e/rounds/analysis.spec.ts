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

test("幅375pxの詳細は、記録でも分析でも招待をヘッダーのアイコンに出し、「射手管理」は「…」に出す", async ({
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
  const menu = page.getByTestId("round-menu-trigger");
  const item = (key: "inviteMenuItem" | "shooterManage") =>
    page.getByRole("menuitem", { name: roundsText(key) });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/rounds");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await waitForHydration(page);

  // 記録。
  await expect(invite).toBeVisible();
  await menu.click();
  await expect(item("shooterManage")).toBeVisible();
  await expect(item("inviteMenuItem")).toBeHidden();
  await page.keyboard.press("Escape");

  // 分析では、「プリセット」と同じ位置が分析条件のボタンに替わる。
  await page
    .getByRole("radio", { name: roundsText("detailViewOption.analysis") })
    .click();
  await expect(page.getByTestId("analysis-filter-toggle")).toBeInViewport({
    ratio: 1,
  });
  await expect(invite).toBeInViewport({ ratio: 1 });
  await expect(menu).toBeInViewport({ ratio: 1 });
});

for (const totalEnds of [12, 13, 36]) {
  test(`幅375pxの得点推移は、${totalEnds}エンドの${totalEnds > 12 ? "先の方を、グラフを横にスクロールして見る" : "全てを幅に収める"}`, async ({
    page,
  }) => {
    const name = `推移-${totalEnds}-${Date.now()}`;
    await createRound({
      email: getCaseUserEmail(),
      name,
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds, arrowsPerEnd: 3 }],
    });
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/rounds");
    await page.getByRole("link", { name: new RegExp(name) }).click();
    await waitForHydration(page);
    await page
      .getByRole("radio", { name: roundsText("detailViewOption.analysis") })
      .click();
    const first = page.getByTestId("analysis-trend-1-1");
    const last = page.getByTestId(`analysis-trend-1-${totalEnds}`);

    await first.scrollIntoViewIfNeeded();
    await expect(first).toBeInViewport({ ratio: 1 });

    // スクロール前に、12エンド目までが幅に収まる。端の1px未満の丸めは許す。
    await expect(page.getByTestId("analysis-trend-1-12")).toBeInViewport({
      ratio: 0.95,
    });

    if (totalEnds > 12) {
      await expect(last).not.toBeInViewport();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      // 横に動くのはグラフだけで、画面は横にスクロールしない。
      await expect(first).not.toBeInViewport({ ratio: 0.5 });
      expect(await page.evaluate(() => window.scrollX)).toBe(0);
    }
  });
}

test("分析の枠は幅に入るだけ横に並んで幅がそろい、横に並ぶ枠は高さと統計の上端もそろい、高さ200pxの着弾の図に全ての矢が収まり、拡大しても点の大きさは変わらない", async ({
  page,
}) => {
  const name = `グルーピング-${Date.now()}`;
  await createRound({
    email: getCaseUserEmail(),
    name,
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 13, arrowsPerEnd: 3 }],
    // 1本は的の外の余白の端に置く。
    shots: [
      [-30, 20],
      [30, -20],
      [0, 70],
    ].map(([x, y], index) => ({
      distanceIndex: 0,
      endNumber: 1,
      shotNumber: index + 1,
      scoreStr: "5",
      scoreInt: 5,
      x,
      y,
    })),
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/rounds");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await waitForHydration(page);
  await page
    .getByRole("radio", { name: roundsText("detailViewOption.analysis") })
    .click();
  const cards = (
    [
      "analysisChartHeading",
      "analysisGroupingHeading",
      "analysisTrendHeading",
    ] as const
  ).map((key) => page.getByRole("region", { name: roundsText(key) }));
  const figure = page.getByTestId("analysis-grouping-target");
  const dots = page.getByTestId("analysis-grouping-shot");
  const boxOf = async (locator: typeof figure) => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("表示されていない");
    return box;
  };
  const boxes = () => Promise.all(cards.map(boxOf));
  // 図の高さと、全ての点が図の中にあること。
  const expectFitted = async () => {
    await expect(dots).toHaveCount(3);
    await expect(async () => {
      const area = await boxOf(figure);
      expect(area.height).toBeCloseTo(200, 0);
      for (const dot of await dots.all()) {
        const box = await boxOf(dot);
        expect(box.x).toBeGreaterThanOrEqual(area.x);
        expect(box.y).toBeGreaterThanOrEqual(area.y);
        expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
        expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
      }
    }).toPass();
  };
  const sameSize = (a: { width: number; height: number }, b: typeof a) => {
    expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(1);
  };
  const sameWidth = (a: { width: number }, b: typeof a) => {
    expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
  };
  // 枠の最後の統計が、枠の中に収まる。
  const expectContained = async () => {
    for (const card of cards) {
      expect(
        await card.evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(0);
    }
  };

  // 得点分布と得点推移の図(軸の文字と値の余白を含む)の高さ。横軸の項目から図の外枠までたどる。
  const plots = [
    page.getByTestId("analysis-row-M").locator("xpath=../../.."),
    page.getByTestId("analysis-trend-1-1").locator("xpath=../../../.."),
  ];
  const expectPlotHeights = async (distribution: number, trend: number) => {
    await expect(async () => {
      expect((await boxOf(plots[0])).height).toBeCloseTo(distribution, 0);
      expect((await boxOf(plots[1])).height).toBeCloseTo(trend, 0);
    }).toPass();
  };
  // 枠ごとの最初の統計の上端。
  const statTops = async () =>
    Promise.all(
      ["total", "grouping-count", "trend-max"].map(
        async (id) => (await boxOf(page.getByTestId(`analysis-${id}`))).y,
      ),
    );

  // 375px幅では1列で、幅がそろい、高さは中身なり(補足のあるグルーピングが高い)。
  await expectFitted();
  let [distribution, grouping, trend] = await boxes();
  expect(grouping.y).toBeGreaterThan(distribution.y + distribution.height);
  expect(trend.y).toBeGreaterThan(grouping.y + grouping.height);
  sameWidth(grouping, distribution);
  sameWidth(trend, distribution);
  expect(grouping.height).toBeGreaterThan(distribution.height + 1);
  await expectContained();
  await expectPlotHeights(160, 160);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

  // 横向きでも、着弾の図の高さは変わらず全ての点が入る。
  await page.setViewportSize({ width: 667, height: 375 });
  await expectFitted();

  // 2列の幅では、同じ行の2つは高さがそろい、推移は次の行に同じ幅で置く。
  await page.setViewportSize({ width: 1000, height: 720 });
  await expect(async () => {
    [distribution, grouping, trend] = await boxes();
    expect(grouping.y).toBeCloseTo(distribution.y, 0);
    expect(trend.y).toBeGreaterThan(distribution.y + distribution.height);
    sameSize(grouping, distribution);
    sameWidth(trend, distribution);
    const [first, second] = await statTops();
    expect(second).toBeCloseTo(first, 0);
  }).toPass();
  await expectContained();
  // 同じ行の得点分布は伸び、次の行の得点推移は伸びない。
  await expectPlotHeights(200, 160);

  // 3列の幅では横に並び、13エンドの推移は枠の中で横にスクロールする。
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(async () => {
    [distribution, grouping, trend] = await boxes();
    expect(grouping.y).toBeCloseTo(distribution.y, 0);
    expect(trend.y).toBeCloseTo(distribution.y, 0);
    sameSize(grouping, distribution);
    sameSize(trend, distribution);
    const [first, second, third] = await statTops();
    expect(second).toBeCloseTo(first, 0);
    expect(third).toBeCloseTo(first, 0);
  }).toPass();
  await expectPlotHeights(200, 200);
  await expectContained();
  await page.getByTestId("analysis-trend-1-1").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("analysis-trend-1-13")).not.toBeInViewport({
    ratio: 0.5,
  });

  // 拡大すると点の間隔は広がり、点の大きさは変わらない。
  await figure.scrollIntoViewIfNeeded();
  await expectFitted();
  const gap = async () =>
    (await boxOf(dots.nth(1))).x - (await boxOf(dots.nth(0))).x;
  const width = await gap();
  const size = (await boxOf(dots.first())).width;
  await figure.hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -50);
  await page.keyboard.up("Control");
  await expect.poll(gap).toBeGreaterThan(width * 1.2);
  expect((await boxOf(dots.first())).width).toBeCloseTo(size, 1);
});
