import type { Locator, Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { waitForHydration } from "../helpers/auth";
import { getDistanceIds, openOtherDevice } from "../helpers/other-device";
import { addRound, createPreparedUser } from "../helpers/round-fixtures";
import { cell, expectCells } from "../helpers/score-cells";
import { createOtherUser, createTeam, nameUser } from "../helpers/teams";

const roundsText = translatorFor("rounds");
const teamsText = translatorFor("teams");

test.use({ storageState: { cookies: [], origins: [] } });

const named = (shooterNumber: string, name: string) =>
  roundsText("shooterLabelNamed", { number: shooterNumber, name });

// 要素の中心。寸法は、ドラッグで押す場所と離す場所を決めるためだけに使う。
async function centerOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Element to drag is not visible.");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function dragWithMouse(page: Page, source: Locator, target: Locator) {
  const from = await centerOf(source);
  const to = await centerOf(target);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

test("所有者がチームの仲間と共有し、射手2の行へドラッグして割り当て、射手2を選んで記録すると、矢は射手2で保存され、再読み込み後にその矢のマスを押すと射手2に仲間の名前が出る", async ({
  page,
}) => {
  // 同じチームの2人と、自分の入力中のラウンドを用意して開く。
  const owner = await createPreparedUser(page, "e2e-shooters-owner");
  const mate = await createOtherUser("e2e-shooters-mate");
  await nameUser(owner, "佐藤");
  await nameUser(mate, "鈴木");
  await createTeam(mate, "射手", [owner]);
  const roundId = await addRound(owner, "射手の共有", "2026-08-24");
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);

  // 共有のボタンから「追加」を押し、仲間と共有すると、仲間の行が「共有取消」になる。
  await page.getByTestId("round-share-trigger").click();
  await page.getByTestId("round-members-add").click();
  await page
    .getByRole("button", {
      name: roundsText("membersShareNamed", { name: "鈴木" }),
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: roundsText("membersUnshareNamed", { name: "鈴木" }),
    }),
  ).toBeEnabled();

  // Escapeでラウンド共有だけを閉じ、射手を登録に戻る。
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("round-share-dialog")).toHaveCount(0);
  await expect(page.getByTestId("round-members-add")).toBeVisible();

  // 仲間のタグをマウスで射手2の行へ置く。
  const tag = page
    .getByTestId("owner-column")
    .getByTestId("owner-tag")
    .filter({ hasText: "鈴木" });
  await expect(tag).toBeEnabled();
  const numbered = page.waitForResponse(
    "**/rest/v1/rpc/set_round_owner_number",
  );
  await dragWithMouse(page, tag, page.getByTestId("shooter-slot-2"));
  expect((await numbered).ok()).toBe(true);
  await expect(page.getByTestId("shooter-slot-2")).toContainText("鈴木");

  // ダイアログを閉じて射手2を選び、点数を書く。
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("round-members-dialog")).toHaveCount(0);
  await page.getByTestId("shooter-select").click();
  await page.getByRole("option", { name: named("2", "鈴木") }).click();
  await expect(page.getByTestId("shooter-select")).toContainText(
    named("2", "鈴木"),
  );
  const recorded = page.waitForResponse("**/rest/v1/rpc/record_shots");
  await page.getByTestId("score-button-9").click();
  expect((await recorded).ok()).toBe(true);

  // 公開APIで、矢が番号2で保存されたことを確かめる。
  const { supabase } = await openOtherDevice(owner.email, owner.password);
  const [distanceId] = await getDistanceIds(supabase, roundId);
  const { data, error } = await supabase
    .from("shots")
    .select("shot_number, score_str, shooter_number")
    .eq("distance_id", distanceId);
  expect(error).toBeNull();
  expect(data).toEqual([{ shot_number: 1, score_str: "9", shooter_number: 2 }]);

  // 再読み込みすると選択は自分の番号に戻り、記録した矢のマスを押すと射手2に仲間の名前が出る。
  await page.reload();
  await waitForHydration(page);
  await expectCells(page, 1, 1, ["9", null, null]);
  await expect(page.getByTestId("shooter-select")).toContainText(
    named("1", "佐藤"),
  );
  await cell(page, 1, 1, 1).click();
  await expect(page.getByTestId("shooter-select")).toContainText(
    named("2", "鈴木"),
  );
});

test("チームに所属しない所有者が、射手を登録の「追加」で開いたラウンド共有の「チームに参加」を押すと、チームの追加の画面が表示される", async ({
  page,
}) => {
  const owner = await createPreparedUser(page, "e2e-shooters-no-team");
  const roundId = await addRound(owner, "チーム未参加", "2026-08-24");
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);

  // 共有のボタンから「追加」を押し、ラウンド共有を開く。
  await page.getByTestId("round-share-trigger").click();
  await page.getByTestId("round-members-add").click();
  await expect(page.getByText(roundsText("membersNoTeam"))).toBeVisible();

  // 「チームに参加」を押すと、チームの追加の画面が表示される。
  await page.getByRole("link", { name: roundsText("membersJoinTeam") }).click();
  await expect(page).toHaveURL(/\/teams\/new$/);
  await expect(
    page.getByRole("heading", { level: 1, name: teamsText("addTeam") }),
  ).toBeVisible();
});
