import type { Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { targetFaceDescription } from "@/features/rounds/ui/target-face-label-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { roundPath } from "@/routes";
import { expect, test, testWithoutTurnstile } from "../fixtures";
import {
  getSharedEmail,
  injectStoredSession,
  SHARED_AUTH_STATE_PATH,
  SHARED_PASSWORD,
  waitForHydration,
} from "../helpers/auth";
import { expectNoPendingOps, expectNoUnackedOps } from "../helpers/op-log";
import { disableRound, openOtherDevice } from "../helpers/other-device";
import {
  blockTargetFacesOnDevice,
  expectRoundBasesFetched,
  openNewRoundThenGoOffline,
  TARGET_FACES_REST,
} from "../helpers/reference-data";
import { addRound, createPreparedUser } from "../helpers/round-fixtures";
import { roundName } from "../helpers/round-name";
import { createRound } from "../helpers/rounds";
import { expectCells, expectPointedCell } from "../helpers/score-cells";
import {
  comeBackOnline,
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";

const roundsText = translatorFor("rounds");
const sharedText = translatorFor("shared");

test.use({ storageState: SHARED_AUTH_STATE_PATH });

type RoundInput = Omit<Parameters<typeof createRound>[0], "email" | "password">;

// 既定は、1距離・12エンド・3射のラウンド。
async function openRound(page: Page, overrides: Partial<RoundInput> = {}) {
  const roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "詳細テスト",
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    ...overrides,
  });
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
  return roundId;
}

function shot(
  distanceIndex: number,
  endNumber: number,
  shotNumber: number,
  score: string,
) {
  return {
    distanceIndex,
    endNumber,
    shotNumber,
    scoreStr: score,
    scoreInt: score === "X" ? 10 : Number(score),
  };
}

const TWO_DISTANCES = [
  { distance: 18, totalEnds: 12, arrowsPerEnd: 3 },
  { distance: 30, totalEnds: 12, arrowsPerEnd: 3 },
];

test("記録済みの得点があるラウンドを開くと、スコアカードが表示され、ラウンド結果に合計が、距離結果に距離ごとの小計と、Xのある的ではX数と最高点数が表示される", async ({
  page,
}) => {
  await openRound(page, {
    distances: TWO_DISTANCES,
    shots: [shot(0, 1, 1, "X"), shot(0, 1, 2, "8"), shot(1, 1, 1, "5")],
  });

  await expect(page.getByTestId("round-config-summary")).toBeVisible();
  await expect(page.getByTestId("end-row-1-1")).toBeVisible();
  await expect(page.getByTestId("round-summary")).toContainText(
    roundsText("roundTotal", { total: "23" }),
  );
  await expect(page.getByTestId("distance-summary-1")).toContainText(
    roundsText("distanceSubtotal", { total: "18" }),
  );
  await expect(page.getByTestId("distance-summary-2")).toContainText(
    roundsText("distanceSubtotal", { total: "5" }),
  );
  await expect(page.getByTestId("distance-top-scores-1")).toHaveText(
    "10: 1 / X: 1",
  );
});

test("「戻る」リンクを押すと、ホームへ移動する", async ({ page }) => {
  await openRound(page);

  await page.getByRole("link", { name: roundsText("back") }).click();

  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByTestId("new-round-fab")).toBeVisible();
});

test("履歴を2つ戻って詳細から別の詳細へ移ると、前のラウンドでなく、URLのラウンドが表示される", async ({
  page,
}) => {
  const suffix = Date.now();
  const nameA = `履歴の詳細A-${suffix}`;
  const nameB = `履歴の詳細B-${suffix}`;
  // 詳細Bは、端末が同期で取り込めるよう、詳細Aを開く前に作る。
  await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: nameB,
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  await openRound(page, { name: nameA });

  // 詳細Aからホームへ戻り、ホームのカードから詳細Bを開く。
  await page.getByRole("link", { name: roundsText("back") }).click();
  await page.getByRole("link", { name: new RegExp(nameB) }).click();
  await expect(roundName(page)).toContainText(nameB);

  // 履歴を2つ戻り、詳細Aへ移る。
  await page.evaluate(() => window.history.go(-2));

  await expect(roundName(page)).toContainText(nameA);
});

const MISSING_ROUND_PATH = roundPath("00000000-0000-0000-0000-000000000000");
const ROUND_DETAIL_REST = "**/rest/v1/rounds?*";

test("存在しないラウンドを開くと、枠内に「ラウンドが見つかりません。」と「戻る」リンクが表示される", async ({
  page,
}) => {
  await page.goto(MISSING_ROUND_PATH);

  await expect(page.getByText(roundsText("detailNotFound"))).toBeVisible();
  await expect(
    page.getByRole("link", { name: roundsText("back") }),
  ).toBeVisible();
});

test("端末にオフラインで開ける内容がないラウンドを開いて通信できないとき、「戻る」リンクと「読み込みに失敗しました。」と再試行ボタンが表示される", async ({
  page,
}) => {
  // 裏の取得の再試行の間にService Workerが制御を始めるため、contextで止める。
  await page
    .context()
    .route(ROUND_DETAIL_REST, (route) => route.abort("failed"));

  await page.goto(MISSING_ROUND_PATH);

  await expect(
    page.getByRole("link", { name: roundsText("back") }),
  ).toBeVisible();
  // 取得の再試行が尽きるまで約7秒かかり、10秒の打ち切りより前に失敗が表示される。
  await expect(page.getByText(sharedText("fetchFailed"))).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByRole("button", { name: sharedText("fetchRetry") }),
  ).toBeVisible();
});

// オフラインの/rounds/newで開始し、的の一覧の保存分が無い、作成が未確定のラウンド詳細を開く。
// 内容を出さない間は水和の属性が付かないため、startRoundOfflineを使わない。
async function startRoundOfflineWithoutTargetFaces(page: Page) {
  await blockTargetFacesOnDevice(page);
  // 的の一覧の取得を止めているため、一括の取得の完了は待たない。
  await openNewRoundThenGoOffline(page, { waitForTargetFaces: false });
  await page.getByTestId("round-start-button").click();
  await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+$/);
}

test("的の一覧を端末に保存せずにオフラインで開始したラウンドは、内容が表示されず「ネットワークに接続されていません」が表示され、オンラインに戻ると内容が表示される", async ({
  page,
}) => {
  await startRoundOfflineWithoutTargetFaces(page);
  await expect(page.getByText(sharedText("fetchOffline"))).toBeVisible();
  await expect(page.getByTestId("round-summary")).toHaveCount(0);

  // 的の一覧の取得を戻してオンラインに戻り、ラウンドの内容が表示されるのを確かめる。
  await page.context().unroute(TARGET_FACES_REST);
  await comeBackOnline(page.context(), page);
  await expect(page.getByTestId("round-summary")).toBeVisible();
  await expect(page.getByText(sharedText("fetchOffline"))).toHaveCount(0);
});

test("他の端末で記録した入力中のラウンドは、オンラインで取得を済ませた後なら、一度も開かずにオフラインで再起動して開いても、記録と合計と最初の空のマスとテンキーが表示される", async ({
  profile,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing application URL in e2e test.");
  // 他の端末で記録した入力中のラウンドを用意し、この端末でサインインして端末への取得を済ませる。
  const roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "他端末で記録",
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    shots: [shot(0, 1, 1, "X"), shot(0, 1, 2, "8")],
  });
  const first = await profile.open();
  // 他の端末の記録の準備で確認済みのセッションを渡す(画面のサインインは同じ宛先の送信間隔を待つため)。
  await injectStoredSession(first.context, baseURL, getSharedEmail());
  await first.page.goto("/rounds");
  await waitForHydration(first.page);
  await waitForServiceWorkerControl(first.page);
  await expectRoundBasesFetched(first.page, { roundIds: [roundId] });

  // ブラウザを開き直してオフラインにし、一度も開いていないラウンドを開く。
  await profile.close();
  const { context, page } = await profile.open();
  await goOffline(context);
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);
  await expect(page.getByTestId("round-summary")).toContainText(
    roundsText("roundTotal", { total: "18" }),
  );
  await expect(page.getByTestId("distance-summary-1")).toContainText("18m");
  await expectCells(page, 1, 1, ["X", "8", null]);
  await expectPointedCell(page, 1, 1, 3);
  // 的の中心の拡大図(得点の文字を持つ図)。
  await expect(
    page.getByTestId("distance-summary-1").locator("svg:has(text)").first(),
  ).toBeVisible();
  await expect(page.getByTestId("score-button-9")).toBeVisible();
});

test("端末の内容で表示しているラウンドが、他の端末で削除されていたと分かると、その画面のまま見つからない表示になる", async ({
  page,
}) => {
  // ホームを開き、入力中のラウンドと的の一覧を端末に保持させる。
  const roundId = await createRound({
    email: getSharedEmail(),
    password: SHARED_PASSWORD,
    name: "他の端末で削除",
    roundDate: "2026-08-24",
    distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
  });
  await page.goto("/rounds");
  await expectRoundBasesFetched(page, { roundIds: [roundId] });

  // 他の端末がラウンドを削除した後に、取得が保留された状態で詳細を開き、端末の内容でラウンドが表示されることを確かめる。
  const { supabase } = await openOtherDevice(getSharedEmail(), SHARED_PASSWORD);
  await disableRound(supabase, roundId);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // 取得を保留したまま端末の内容で表示されることを確かめるため、ラウンドの取得を保留する。
  // Service Workerが制御する文書の通信も止めるため、contextで止める。
  await page.context().route("**/rest/v1/rounds?*", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(`/rounds/${roundId}`);
  await expect(roundName(page)).toContainText("他の端末で削除");

  // 保留を解き、取得でラウンドが無いと分かると、詳細のURLのまま見つからない表示と戻るリンクが出ることを確かめる。
  release();
  await expect(page.getByText(roundsText("detailNotFound"))).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/rounds/${roundId}$`));
  await expect(
    page.getByRole("link", { name: roundsText("back") }),
  ).toBeVisible();
});

// 公式の的: ラウンドの準備で使うアウトドア・122cmと、選び直し先のアウトドア・80cmの5〜10点。
const OUTDOOR_122CM_FACE_ID = "a1000000-0000-0000-0000-000000000001";
const OUTDOOR_80CM_FIVE_ZONE_FACE_ID = "a1000000-0000-0000-0000-000000000003";
const OUTDOOR_80CM_FIVE_ZONE_DESCRIPTION = targetFaceDescription({
  format: "outdoor",
  size: 80,
  bowTypes: ["recurve", "compound", "barebow"],
  minScore: 5,
  maxScore: 10,
  hasX: true,
  tenRadius: 4,
  placement: "single",
});

// 現在と取得する項目の並びが違う的の取得のselect(配置が無く、名称を持つ)。
const TARGET_FACE_SELECT_WITH_NAME =
  "id, name, size, format, bow_type, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))";

// ケースだけの利用者で前提を作るため、共有の認証状態を使わない。
test.describe("使い捨てのユーザー", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  // ケースだけの利用者と未記録のラウンドを用意して詳細を開き、的の一覧とラウンドが端末に保存され、Service Workerがページを制御するまで待つ。
  async function openRoundSavedOnDevice(page: Page) {
    const credentials = await createPreparedUser(page, "e2e-offline-face");
    const roundId = await addRound(credentials, "オフラインの的", "2026-08-24");
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    await expect(page.getByTestId("round-summary")).toBeVisible();
    await expectRoundBasesFetched(page, { roundIds: [roundId] });
    await waitForServiceWorkerControl(page);
    await expect(page.getByTestId("round-summary")).toBeVisible();
    return { credentials, roundId };
  }

  // 端末の的の保存を、取得する項目の並びが違う形(別のselectのshapeで、的は名称を持ち配置が無い)へ書き換える。
  async function replaceSavedTargetFacesWithDifferentShape(page: Page) {
    await page.evaluate((shape) => {
      for (const [key, value] of Object.entries(localStorage)) {
        if (!key.startsWith("aims:reference:target-faces:")) continue;
        const stored = JSON.parse(value) as {
          data: { placement?: string }[];
        };
        const data = stored.data.map(({ placement: _, ...face }) => ({
          ...face,
          name: "項目の並びが違う的",
        }));
        localStorage.setItem(key, JSON.stringify({ ...stored, shape, data }));
      }
    }, TARGET_FACE_SELECT_WITH_NAME);
  }

  // サーバーに保存された、ラウンドの唯一の距離の的と、生きている矢("エンド-マスの番号:点数"の文字列の順)。
  async function savedDistance(supabase: SupabaseClient, roundId: string) {
    const { data, error } = await supabase
      .from("distances")
      .select(
        "target_face_id, shots(end_number, shot_number, score_str, disabled_at)",
      )
      .eq("round_id", roundId)
      .single();
    if (error) throw error;
    return {
      targetFaceId: data.target_face_id as string,
      shots: data.shots
        .filter((shot) => shot.disabled_at === null)
        .map(
          (shot) => `${shot.end_number}-${shot.shot_number}:${shot.score_str}`,
        )
        .sort(),
    };
  }

  test("的の一覧を端末に保存していると、オフラインで的を選び直して点数を記録でき、オンラインに戻ると保存される", async ({
    page,
    context,
  }) => {
    const { credentials, roundId } = await openRoundSavedOnDevice(page);

    // オフラインでラウンドを開き直し、端末の内容が表示されることを確かめる。
    await goOffline(context);
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    await expect(page.getByTestId("round-summary")).toBeVisible();

    // 距離の的を読み上げの説明で選び直して保存し、選んだ的の点数のキーに変わることを確かめる。
    await page.getByTestId("distance-config-toggle-1").click();
    await page.getByTestId("target-face-picker-trigger").click();
    await page
      .getByRole("button", {
        name: OUTDOOR_80CM_FIVE_ZONE_DESCRIPTION,
        exact: true,
      })
      .click();
    await expect(
      page.getByTestId("target-face-picker-trigger"),
    ).toHaveAccessibleName(
      roundsText("targetFaceTrigger", {
        name: OUTDOOR_80CM_FIVE_ZONE_DESCRIPTION,
      }),
    );
    await page.getByTestId("distance-config-save-1").click();
    await expect(page.getByTestId("distance-config-save-1")).toBeHidden();
    await expect(page.getByTestId("score-button-5")).toBeVisible();
    await expect(page.getByTestId("score-button-4")).toHaveCount(0);

    // 点数を1本記録し、マスに表示されることを確かめる。
    await page.getByTestId("score-button-5").click();
    await expectCells(page, 1, 1, ["5", null, null]);

    // オンラインに戻り、選び直した的と矢が保存されることを確かめる。
    await comeBackOnline(context, page);
    const { supabase } = await openOtherDevice(
      credentials.email,
      credentials.password,
    );
    await expect
      .poll(() => savedDistance(supabase, roundId), { timeout: 30_000 })
      .toEqual({
        targetFaceId: OUTDOOR_80CM_FIVE_ZONE_FACE_ID,
        shots: ["1-1:5"],
      });
  });

  test("取得する項目の並びが違う的の保存しかない端末は、オフラインではラウンド詳細に「ネットワークに接続されていません」が表示されて入力できず、オンラインに戻ると内容が表示されて入力を再開できる", async ({
    page,
    context,
  }) => {
    const { credentials, roundId } = await openRoundSavedOnDevice(page);
    const { supabase } = await openOtherDevice(
      credentials.email,
      credentials.password,
    );

    // オンラインで1本記録し、サーバーに保存されて、端末が送信の確定を保存するまで進む。
    await page.getByTestId("score-button-9").click();
    await expectCells(page, 1, 1, ["9", null, null]);
    await expect
      .poll(() => savedDistance(supabase, roundId), { timeout: 30_000 })
      .toEqual({ targetFaceId: OUTDOOR_122CM_FACE_ID, shots: ["1-1:9"] });
    await expectNoUnackedOps(page, roundId);

    // オンラインのまま読み込み直し、開く取得が確定済みの操作を端末の列から外すまで進む。
    await page.reload();
    await waitForHydration(page);
    await expectNoPendingOps(page, roundId);

    // オフラインで詳細を開き直し、端末の内容が表示されることを確かめる。
    await goOffline(context);
    // オンラインの文書を破棄し、遅れた的の取得が次の書き換えを戻さないようにする。
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    await expect(page.getByTestId("round-summary")).toBeVisible();

    // 的の保存を項目の並びが違う形にして読み込み直し、内容とテンキーが表示されないことを確かめる。
    await replaceSavedTargetFacesWithDifferentShape(page);
    // 内容を出さない間は水和の属性が付かないため、水和を待たない。
    await page.reload();
    await expect(page.getByText(sharedText("fetchOffline"))).toBeVisible();
    await expect(page.getByTestId("round-summary")).toHaveCount(0);
    await expect(page.getByTestId(/^score-button-/)).toHaveCount(0);

    // オンラインに戻り、記録を含む内容が表示されて、次のマスから入力できることを確かめる。
    await comeBackOnline(context, page);
    await expect(page.getByTestId("round-summary")).toBeVisible();
    await expect(page.getByText(sharedText("fetchOffline"))).toHaveCount(0);
    await expectCells(page, 1, 1, ["9", null, null]);
    await expectPointedCell(page, 1, 1, 2);

    // 2本目を記録し、2本とも保存されることを確かめる。
    await page.getByTestId("score-button-8").click();
    await expectCells(page, 1, 1, ["9", "8", null]);
    await expect
      .poll(() => savedDistance(supabase, roundId), { timeout: 30_000 })
      .toEqual({
        targetFaceId: OUTDOOR_122CM_FACE_ID,
        shots: ["1-1:9", "1-2:8"],
      });
  });

  testWithoutTurnstile(
    "履歴のカードから開いた詳細の戻るで履歴へ、ホームのカードから開いた詳細の戻るでホームへ戻る",
    async ({ page }) => {
      const suffix = `${Date.now()}`;
      const credentials = await createPreparedUser(page, "e2e-history");
      const completedName = `完了-${suffix}`;
      const inProgressName = `入力中-${suffix}`;
      const completedId = await addRound(
        credentials,
        completedName,
        "2026-05-01",
        {
          completed: true,
        },
      );
      const inProgressId = await addRound(
        credentials,
        inProgressName,
        "2026-04-01",
      );

      // 履歴のカードから詳細を開き、戻るで履歴へ戻る。
      await page.goto("/rounds/history");
      await page.getByRole("link", { name: new RegExp(completedName) }).click();
      await expect(page).toHaveURL(new RegExp(`/rounds/${completedId}`));
      await waitForHydration(page);
      await page.getByRole("link", { name: roundsText("back") }).click();
      await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);

      // ホームのカードから詳細を開き、戻るでホームへ戻る。
      await page.goto("/rounds");
      await page
        .getByRole("link", { name: new RegExp(inProgressName) })
        .click();
      await expect(page).toHaveURL(`/rounds/${inProgressId}`);
      await waitForHydration(page);
      await page.getByRole("link", { name: roundsText("back") }).click();
      await expect(page).toHaveURL(/\/rounds$/);
    },
  );
});
