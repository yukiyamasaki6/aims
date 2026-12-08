import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  getSharedEmail,
  SHARED_AUTH_STATE_PATH,
  SHARED_PASSWORD,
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

// 射手の番号の受理と拒否の代表。番号の値の網羅はpgTAPで確かめる。nullは、番号のキーの省略を表す。
const ACCEPTED_NUMBER = "4";
const REJECTED_NUMBERS = [null, "5"];
const accepted = { status: 200, code: null };
const rejected = { status: 422, code: "PT422" };

test.describe("共有の利用者のラウンド", () => {
  test.use({ storageState: SHARED_AUTH_STATE_PATH });

  test("持ち主の無い番号の矢を直し、戻して進め、消すと、続けて書いた空のマスは同じ番号の矢になり、再読み込み後に書き直した消したマスは自分の番号の矢として保存される", async ({
    page,
  }) => {
    // どの所有者も持たない番号2の矢があるラウンドを開く。矢は公開APIで用意する。
    const device = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
    const roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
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
    // 保存された生きている矢を「マスの番号:点数:射手番号」で返す。
    const savedShots = async () => {
      const { data, error } = await device.supabase
        .from("shots")
        .select("shot_number, score_str, shooter_number")
        .eq("distance_id", distanceId)
        .is("disabled_at", null)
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

  test.describe("用意したラウンド", () => {
    let roundId: string;

    test.beforeEach(async () => {
      roundId = await createRound({
        email: getSharedEmail(),
        password: SHARED_PASSWORD,
        name: "同期テスト",
        roundDate: "2026-08-24",
        format: "outdoor",
        bowType: "recurve",
        distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
      });
    });

    // 公開APIを、利用者のアクセストークンで呼ぶ。数値の書き方をそのまま届けるため、本文は文字列で渡す。
    async function postRpc(supabase: SupabaseClient, fn: string, body: string) {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${fn}`,
        {
          method: "POST",
          headers: {
            apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
            authorization: `Bearer ${data.session?.access_token}`,
            "content-type": "application/json",
          },
          body,
        },
      );
      if (response.ok) return { status: response.status, code: null };
      const { code } = (await response.json()) as { code: string };
      return { status: response.status, code };
    }

    test("矢の記録の公開APIは、どの所有者も持たない番号4を受理して保存し、番号の省略と5をHTTP 422のPT422で拒否する", async () => {
      const { supabase } = await openOtherDevice(
        getSharedEmail(),
        SHARED_PASSWORD,
      );
      const [distanceId] = await getDistanceIds(supabase, roundId);
      // 値ごとに別のマスへ記録する。
      const record = (number: string | null, shotNumber: number) => {
        const shooter = number === null ? "" : `,"shooter_number":${number}`;
        return postRpc(
          supabase,
          "record_shots",
          `{"p_shots":[{"shot_event_id":"${randomUUID()}","distance_id":"${distanceId}","end_number":1,"shot_number":${shotNumber},"score_str":"10","score_int":10${shooter}}]}`,
        );
      };

      expect(await record(ACCEPTED_NUMBER, 1)).toEqual(accepted);
      for (const [index, number] of REJECTED_NUMBERS.entries()) {
        expect(await record(number, index + 2), `番号 ${number}`).toEqual(
          rejected,
        );
      }

      const { data, error } = await supabase
        .from("shots")
        .select("shot_number, shooter_number")
        .eq("distance_id", distanceId)
        .order("shot_number");
      expect(error).toBeNull();
      expect(data).toEqual([{ shot_number: 1, shooter_number: 4 }]);
    });
  });
});
