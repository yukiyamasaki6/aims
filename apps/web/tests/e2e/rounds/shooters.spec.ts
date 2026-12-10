import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  CASE_USER_STATE_PATH,
  getCaseUserEmail,
  waitForHydration,
} from "../helpers/auth";
import {
  getDistanceIds,
  openOtherDevice,
  recordShotAs,
} from "../helpers/other-device";
import { addRound, createPreparedUser } from "../helpers/round-fixtures";
import { createRound } from "../helpers/rounds";
import { cell, expectCells } from "../helpers/score-cells";
import { createOtherUser, createTeam, nameUser } from "../helpers/teams";

const roundsText = translatorFor("rounds");

test.use({ storageState: { cookies: [], origins: [] } });

const named = (shooterNumber: string, name: string) =>
  roundsText("shooterLabelNamed", { number: shooterNumber, name });

test("所有者がチームの仲間と共有し、射手2の行の選択欄で仲間を選んで割り当て、射手2を選んで記録すると、矢は射手2で保存され、再読み込み後にその矢のマスを押すと射手2に仲間の名前が出る", async ({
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
  const mateRow = page
    .getByTestId("member-list")
    .getByRole("listitem")
    .filter({ hasText: "鈴木" });
  await mateRow
    .getByRole("button", { name: roundsText("membersShare"), exact: true })
    .click();
  await expect(
    mateRow.getByRole("button", {
      name: roundsText("membersUnshare"),
      exact: true,
    }),
  ).toBeEnabled();

  // Escapeでラウンド共有だけを閉じ、射手を登録に戻る。
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("round-share-dialog")).toHaveCount(0);
  await expect(page.getByTestId("round-members-add")).toBeVisible();

  // 射手2の行の選択欄で仲間を選ぶ。
  const slotSelect = page.getByTestId("shooter-slot-select-2");
  await expect(slotSelect).toBeEnabled();
  const numbered = page.waitForResponse(
    "**/rest/v1/rpc/set_round_owner_number",
  );
  await slotSelect.click();
  await page.getByRole("option", { name: "鈴木" }).click();
  expect((await numbered).ok()).toBe(true);
  await expect(slotSelect).toContainText("鈴木");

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
  const { supabase } = await openOtherDevice(owner.email);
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

test.describe("ケースの利用者のラウンド", () => {
  test.use({ storageState: CASE_USER_STATE_PATH });

  test("持ち主の無い番号の矢を直し、戻して進め、消すと、続けて書いた空のマスは同じ番号の矢になり、再読み込み後に書き直した消したマスは自分の番号の矢として保存される", async ({
    page,
  }) => {
    // どの所有者も持たない番号2の矢があるラウンドを開く。矢は公開APIで用意する。
    const device = await openOtherDevice(getCaseUserEmail());
    const roundId = await createRound({
      email: getCaseUserEmail(),
      name: "射手の番号の保持テスト",
      roundDate: "2026-08-24",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    });
    const [distanceId] = await getDistanceIds(device.supabase, roundId);
    await recordShotAs(
      device.supabase,
      { distanceId, endNumber: 1, shotNumber: 1 },
      { scoreStr: "8", scoreInt: 8, shooterNumber: 2 },
    );
    // 保存された矢を「マスの番号:点数:射手番号」で返す。
    const savedShots = async () => {
      const { data, error } = await device.supabase
        .from("shots")
        .select("shot_number, score_str, shooter_number")
        .eq("distance_id", distanceId)
        .order("shot_number");
      if (error) throw error;
      return data.map(
        (s) => `${s.shot_number}:${s.score_str}:${s.shooter_number}`,
      );
    };
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    await expectCells(page, 1, 1, ["8", null, null]);

    // 番号2のマスを直し、一つ戻って一つ進める。
    await cell(page, 1, 1, 1).click();
    await page.getByTestId("score-button-9").click();
    await expect.poll(savedShots).toEqual(["1:9:2"]);
    await page.getByTestId("score-button-undo").click();
    await expect.poll(savedShots).toEqual(["1:8:2"]);
    await page.getByTestId("score-button-redo").click();
    await expect.poll(savedShots).toEqual(["1:9:2"]);

    // 番号2のマスを消し、空だった別のマスへ書く。
    await page.getByTestId("score-button-clear").click();
    await expect.poll(savedShots).toEqual([]);
    await cell(page, 1, 1, 2).click();
    await page.getByTestId("score-button-X").click();
    await expect.poll(savedShots).toEqual(["2:X:2"]);

    // 再読み込みしてから、消したマスへ書き直す。
    await page.reload();
    await waitForHydration(page);
    await expectCells(page, 1, 1, [null, "X", null]);
    await cell(page, 1, 1, 1).click();
    await page.getByTestId("score-button-7").click();
    await expect.poll(savedShots).toEqual(["1:7:1", "2:X:2"]);

    // もう一度再読み込みして、画面の点数と射手の番号が保たれることを確かめる。
    await page.reload();
    await waitForHydration(page);
    // 2人の射手の記録があるため、マスは点数とともに記録した射手の番号を示す。
    await expectCells(page, 1, 1, [
      { score: "7", shooter: 1 },
      { score: "X", shooter: 2 },
      null,
    ]);
    expect(await savedShots()).toEqual(["1:7:1", "2:X:2"]);
  });
});
