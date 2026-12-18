import type { Locator, Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  CASE_USER_STATE_PATH,
  getCaseUserEmail,
  waitForHydration,
} from "../helpers/auth";
import { expectKeypadSettled } from "../helpers/keypad";
import { expectNoUnackedOps } from "../helpers/op-log";
import { createRound } from "../helpers/rounds";
import { expectCells } from "../helpers/score-cells";

const roundsText = translatorFor("rounds");

// 屋内60cmの縦の三つ目の的(スポットの中心は上から(0,32)・(0,0)・(0,-32))。
const VERTICAL_FACE_ID = "a1000000-0000-0000-0000-000000000006";

test.use({ storageState: CASE_USER_STATE_PATH });

function center(box: { x: number; y: number; width: number; height: number }) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// 要素の画面上の中心。
async function centerOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("要素が描かれていない");
  return center(box);
}

function firstShotMark(page: Page) {
  return page.getByRole("img", {
    name: roundsText("targetShotMark", { end: "1", shot: "1" }),
  });
}

async function openTargetInput(page: Page) {
  await expectKeypadSettled(page);
  await page.getByTestId("keypad-input-toggle").click();
  await expect(page.getByTestId("target-input")).toBeVisible();
}

test("的入力で三つ目の上のスポットの中心に置くと、その点に中心の点数で記録し、印を帯の外へ動かすとMになり、再読み込みしても残る", async ({
  page,
}) => {
  // 縦の三つ目の距離を持つラウンドを開き、的入力に切り替える。
  const roundId = await createRound({
    email: getCaseUserEmail(),
    name: `着弾位置-${Date.now()}`,
    roundDate: "2026-12-18",
    format: "indoor",
    distances: [
      {
        distance: 18,
        totalEnds: 10,
        arrowsPerEnd: 3,
        targetFaceId: VERTICAL_FACE_ID,
      },
    ],
  });
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
  await openTargetInput(page);

  // 上のスポットの中心をマウスで押して離すと、マスに中心の帯の点数が出て、印が離した点に出る。
  const spotBoxes = await page
    .getByTestId("target-input")
    .locator("svg > g > g")
    .evaluateAll((spots) =>
      spots.map((spot) => {
        const { x, y, width, height } = spot.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  expect(spotBoxes).toHaveLength(3);
  const [topSpot] = [...spotBoxes].sort((a, b) => a.y - b.y);
  const released = center(topSpot);
  await page.mouse.move(released.x, released.y);
  await page.mouse.down();
  await page.mouse.up();
  await expectCells(page, 1, 1, ["10", null, null]);
  const markAt = await centerOf(firstShotMark(page));
  expect(Math.abs(markAt.x - released.x)).toBeLessThan(2);
  expect(Math.abs(markAt.y - released.y)).toBeLessThan(2);

  // 印を押して、触れる領域の左上の角(全ての帯の外)へ動かして離すと、マスがMになる。
  const area = await page.getByTestId("target-input").boundingBox();
  if (!area) throw new Error("的が描かれていない");
  await page.mouse.move(markAt.x, markAt.y);
  await page.mouse.down();
  await page.mouse.move(area.x + 4, area.y + 4, { steps: 5 });
  await page.mouse.up();
  await expectCells(page, 1, 1, ["M", null, null]);

  // サーバーへの反映を待って再読み込みしても、Mと、的入力の印が残る。
  await expectNoUnackedOps(page, roundId);
  await page.reload();
  await waitForHydration(page);
  await expectCells(page, 1, 1, ["M", null, null]);
  await openTargetInput(page);
  await expect(firstShotMark(page)).toBeVisible();
});
