import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, testWithoutTurnstile as it, test } from "../fixtures";
import { CASE_USER_STATE_PATH, waitForHydration } from "../helpers/auth";
import { applyFilter, chooseTeam, openFilter } from "../helpers/history-filter";
import { getRoundRow, openOtherDevice } from "../helpers/other-device";
import { expectRoundBasesFetched } from "../helpers/reference-data";
import {
  addRound,
  type Credentials,
  createPreparedUser,
  createRoundFixture,
  signInFreshUser,
} from "../helpers/round-fixtures";
import { editRoundName, roundName } from "../helpers/round-name";
import { sectionOf } from "../helpers/sections";
import {
  comeBackOnline,
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";
import { prepareTeammates } from "../helpers/team-rounds";
import { createOtherUser, createTeam, nameUser } from "../helpers/teams";

const navigationText = translatorFor("navigation");
const roundsText = translatorFor("rounds");

// 公式の的: アウトドア・122cmと、アウトドア・80cmの1〜10点。
const LARGE_FACE_ID = "a1000000-0000-0000-0000-000000000001";
const SMALL_FACE_ID = "a1000000-0000-0000-0000-000000000002";

test.use({ storageState: CASE_USER_STATE_PATH });

// 選択欄を開いて、名前の項目を選ぶ。
async function chooseOption(page: Page, testId: string, optionName: string) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
}

const SCORE_DESC = roundsText("historyScoreDirection.desc");
const DATE_ASC = roundsText("historyDateDirection.asc");

// 履歴の1ページ目の取得(起点なし)と続きの取得を数えるため、履歴の関数(rounds_list)の呼び出しを記録する。
function trackRoundsListRequests(page: Page) {
  const bodies: { p_after?: unknown }[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/rpc/rounds_list")
    ) {
      bodies.push(request.postDataJSON());
    }
  });
  return {
    firstPages: () => bodies.filter((body) => body.p_after == null).length,
    all: () => bodies.length,
  };
}

// 履歴の関数の呼び出しを、ラウンド単位(rounds_list)と距離単位(distances_list)に分けて数える。
function trackHistoryRpcRequests(page: Page) {
  const bodies: { name: string }[] = [];
  page.on("request", (request) => {
    const name = /\/rpc\/(rounds_list|distances_list)/.exec(request.url())?.[1];
    if (request.method() === "POST" && name) {
      bodies.push({ name });
    }
  });
  const count = (name: string) =>
    bodies.filter((body) => body.name === name).length;
  return {
    rounds: () => count("rounds_list"),
    distances: () => count("distances_list"),
  };
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 距離ごとの小計の一覧の距離の表記。
function distanceText(distance: number) {
  return roundsText("historyDistanceMarked", { distance: String(distance) });
}

// 距離単位のカードの表示(日付、ラウンドの名前、距離、小計)を照合する式。小計はカードの末尾に表示される。
function distanceCard(
  name: string,
  date: string,
  distance: number,
  total: number,
) {
  return new RegExp(
    `${escapeRegExp(date.replaceAll("-", "/"))}.*${escapeRegExp(name)}.*${escapeRegExp(distanceText(distance))}${total}$`,
  );
}

// 屋外の形(各距離6エンド×6射)の距離の行。
function outdoorDistances(...distances: number[]) {
  return distances.map((distance) => ({
    distance,
    totalEnds: 6,
    arrowsPerEnd: 6,
  }));
}

// 残りはMで埋め、指定した小計を保ったまま全エンドを完射したデータにする。
function completedShots(
  scores: number[],
  arrowsPerEnd = 3,
  totalEnds = 12,
  distanceIndex = 0,
) {
  return Array.from({ length: arrowsPerEnd * totalEnds }, (_, index) => ({
    scoreStr: scores[index] ? String(scores[index]) : "M",
    scoreInt: scores[index] ?? 0,
    distanceIndex,
    endNumber: Math.floor(index / arrowsPerEnd) + 1,
  }));
}

// 1ページの件数(HISTORY_PAGE_SIZE、50件)を越える件数。
const OVER_ONE_PAGE = 55;

// 完了したラウンドを、2026-04-01から実施日が1日ずつ違う`count`件作る(名前の番号が大きいほど新しい)。1ページを越える件数を作るため、準備を並列の束に分ける。
async function addCompletedRounds(
  credentials: Credentials,
  prefix: string,
  count: number,
  options: { format?: "outdoor" | "indoor"; firstIndex?: number } = {},
): Promise<string[]> {
  const first = options.firstIndex ?? 0;
  const names = Array.from(
    { length: count },
    (_, i) => `${prefix}-${String(first + i).padStart(2, "0")}`,
  );
  await createRoundFixture(credentials, async (fixture) => {
    const batch = 10;
    for (let start = 0; start < names.length; start += batch) {
      const results = await Promise.allSettled(
        names.slice(start, start + batch).map((name, i) =>
          fixture.addRound(
            name,
            new Date(Date.UTC(2026, 3, 1 + first + start + i))
              .toISOString()
              .slice(0, 10),
            {
              completed: true,
              format: options.format,
              shots: [{ scoreStr: "9", scoreInt: 9 }],
            },
          ),
        ),
      );
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
    }
  });
  return names;
}

// 一覧の末尾が見えるまで、最後のカードを見える位置へ動かし続けて、続きの自動の取得を起こす。
async function scrollToHistoryEnd(page: Page) {
  await expect(async () => {
    await page.getByRole("listitem").last().scrollIntoViewIfNeeded();
    await expect(page.getByText(roundsText("historyEnd"))).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });
}

test.describe("履歴", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  it("チームを選んで「ユーザー」欄で仲間の1人だけを残して検索すると、その人が所有者のラウンドだけが表示される", async ({
    page,
  }) => {
    const viewer = await createPreparedUser(page, "e2e-history");
    const mate = await createOtherUser("e2e-history-mate");
    const other = await createOtherUser("e2e-history-other");
    await nameUser(viewer, "佐藤");
    await nameUser(mate, "鈴木");
    await nameUser(other, "高橋");
    await createTeam(mate, "朝練", [viewer, other]);
    await addRound(viewer, "自分の記録", "2026-05-03", { completed: true });
    await addRound(mate, "鈴木の記録", "2026-05-02", { completed: true });
    await addRound(other, "高橋の記録", "2026-05-01", { completed: true });

    // 既定の点数一覧は、自分のラウンドだけを表示し、ユーザー欄は自分の名前で操作できない。
    await page.goto("/rounds/history");
    await expect(page.getByText("自分の記録")).toBeVisible();
    await expect(page.getByText("鈴木の記録")).toHaveCount(0);
    await openFilter(page);
    await expect(page.getByTestId("history-filter-owners")).toHaveText("佐藤");
    await expect(page.getByTestId("history-filter-owners")).toBeDisabled();

    // チームを選ぶと全員になり、鈴木だけを残して検索すると、鈴木のラウンドだけになる。
    await chooseTeam(page, "朝練");
    const owners = page.getByTestId("history-filter-owners");
    await expect(owners).toHaveText(roundsText("historyFilterOwnersAll"));
    await owners.click();
    await page.getByRole("checkbox", { name: "佐藤" }).uncheck();
    await page.getByRole("checkbox", { name: "高橋" }).uncheck();
    await page.keyboard.press("Escape");
    await applyFilter(page);
    await expect(page.getByText("鈴木の記録")).toBeVisible();
    await expect(page.getByText("自分の記録")).toHaveCount(0);
    await expect(page.getByText("高橋の記録")).toHaveCount(0);
  });

  it("ホームの最近の活動は自分の記録だけを出し、チームの詳細は全員の新しい5件を出して、詳細から戻れ、「もっと見る」でチームの条件の点数一覧に6件が出る", async ({
    page,
  }) => {
    const { viewer, mate } = await prepareTeammates(page);
    // 実施日の新しい順。自分と仲間の記録が交互に並ぶ。
    const records = [
      { owner: viewer, name: "自分の6日", date: "2026-05-06" },
      { owner: mate, name: "仲間の5日", date: "2026-05-05" },
      { owner: viewer, name: "自分の4日", date: "2026-05-04" },
      { owner: mate, name: "仲間の3日", date: "2026-05-03" },
      { owner: viewer, name: "自分の2日", date: "2026-05-02" },
      { owner: mate, name: "仲間の1日", date: "2026-05-01" },
    ];
    for (const { owner, name, date } of records) {
      await addRound(owner, name, date, { completed: true });
    }
    const recent = sectionOf(page, "recentActivityHeading");
    const cards = recent.getByRole("listitem");
    const more = recent.getByRole("link", {
      name: roundsText("recentActivityMore"),
    });

    // ホームを開くと、自分の記録だけが出て、「もっと見る」は出ない。
    await page.goto("/rounds");
    await waitForHydration(page);
    await expect(cards).toContainText(["自分の6日", "自分の4日", "自分の2日"]);
    await expect(cards).toHaveCount(3);
    await expect(more).toHaveCount(0);

    // 左パネルからチームを開くと、全員の新しい5件が所有者の名前付きで出る。
    await page
      .getByRole("complementary")
      .getByRole("link", { name: "共有", exact: true })
      .click();
    await expect(page).toHaveURL(/\/teams\/[0-9a-f-]+$/);
    const teamPath = new URL(page.url()).pathname;
    await expect(cards).toContainText(
      records.slice(0, 5).map(({ name }) => name),
    );
    await expect(cards).toHaveCount(5);
    await expect(cards.filter({ hasText: "仲間の5日" })).toContainText("鈴木");
    await expect(cards.filter({ hasText: "自分の6日" })).toContainText("佐藤");

    // 仲間のカードから詳細を開き、「戻る」でチームの詳細に戻る。
    await cards.filter({ hasText: "仲間の5日" }).getByRole("link").click();
    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]+\?from=/);
    await page.getByRole("link", { name: roundsText("back") }).click();
    await expect(page).toHaveURL(teamPath);

    // 「もっと見る」を押すと、チームで絞った点数一覧に全ての記録が出る。
    await more.click();
    await expect(page).toHaveURL(/\/rounds\/history(\?return=1)?$/);
    await expect(page.getByRole("main").getByRole("listitem")).toContainText(
      records.map(({ name }) => name),
    );
    await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(6);
    await expect(
      page
        .getByRole("button", { name: roundsText("historyTagRemove") })
        .locator(".."),
    ).toHaveText("共有");
  });

  it("ホームの入力中ラウンドを確認して点数一覧を開くと完了ラウンドだけが表示されカードから詳細を開ける", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    await addRound(credentials, "入力中の古い", "2026-01-10", {
      shots: [{ scoreStr: "7", scoreInt: 7 }],
    });
    const completedId = await addRound(
      credentials,
      "完了の新しい",
      "2026-05-01",
      {
        completed: true,
        // 距離ごとの小計(10、3)が合計点(13)と違う値になるよう、2距離に矢を置く。
        distances: outdoorDistances(70, 50),
        shots: [
          { scoreStr: "10", scoreInt: 10, distanceIndex: 0 },
          { scoreStr: "3", scoreInt: 3, distanceIndex: 1 },
        ],
      },
    );

    // ホームで端末の入力中ラウンドを確認する。
    await page.goto("/rounds");
    await waitForHydration(page);
    await expect(page.getByText("入力中の古い")).toBeVisible();

    // 点数一覧へ進み、完了ラウンドの名前、実施日、合計点を確認する。
    await page
      .getByRole("link", { name: navigationText("leftPanelHistory") })
      .click();
    await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: roundsText("historyTitle"),
      }),
    ).toBeVisible();
    const card = page.getByRole("link", { name: /完了の新しい/ });
    await expect(card).toContainText("2026/05/01");
    await expect(card).toContainText(roundsText("formatOption.outdoor"));
    await expect(card).toContainText(roundsText("bowTypeOption.recurve"));
    await expect(card).toContainText(
      new RegExp(
        `${escapeRegExp(distanceText(70))}10${escapeRegExp(distanceText(50))}313$`,
      ),
    );
    await expect(page.getByText("入力中の古い")).toHaveCount(0);
    await expect(page.getByTestId("new-round-fab")).toHaveCount(0);

    // 完了ラウンドのカードを押して、そのラウンドの詳細へ進む。
    await card.click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${completedId}(?:\\?|$)`));
  });

  it("点数一覧から詳細を開いてラウンド名を変え、戻るリンクで戻ると、一覧のカードに新しい名前が出る", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    await addRound(credentials, "変える前の名前", "2026-05-01", {
      completed: true,
      shots: [{ scoreStr: "10", scoreInt: 10 }],
    });

    // 点数一覧を開き、カードから詳細へ進む。
    await page.goto("/rounds/history");
    await page.getByRole("link", { name: /変える前の名前/ }).click();
    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]{36}/);

    // ラウンドの設定でラウンド名を変える。
    await waitForHydration(page);
    await editRoundName(page, "変えた後の名前");
    await expect(roundName(page)).toContainText("変えた後の名前");

    // 戻るリンクで一覧へ戻ると、再読み込みせずに、カードに新しい名前が出る。
    await page.getByRole("link", { name: roundsText("back") }).click();
    await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
    await expect(
      page.getByRole("link", { name: /変えた後の名前/ }),
    ).toBeVisible();
    await expect(page.getByText("変える前の名前")).toHaveCount(0);
  });

  it("点数一覧の表示中にレフトパネルの「点数一覧」を押すと、先頭から取得し直し、戻るとホームへ戻る(履歴を増やさない)", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    await addRound(credentials, "完了の記録", "2026-05-01", {
      completed: true,
    });
    const historyLink = page.getByRole("link", {
      name: navigationText("leftPanelHistory"),
    });
    await page.goto("/rounds");
    await waitForHydration(page);
    await historyLink.click();
    await expect(page.getByText("完了の記録")).toBeVisible();
    await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);

    // 表示中にもう一度押すと、先頭のページを取得し直し、戻りの印の付いたURLに戻る。
    const requests = trackRoundsListRequests(page);
    await historyLink.click();
    await expect.poll(() => requests.firstPages()).toBe(1);
    await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
    await expect(page.getByText("完了の記録")).toBeVisible();

    // 戻ると、点数一覧に留まらず、開く前のホームへ戻る。
    await page.goBack();
    await expect(page).toHaveURL(/\/rounds$/);
  });

  it("完了したラウンドを得点順に並べて種別で絞り込むと、再読み込みと詳細からの戻りで条件が保たれ、リセットで元の並びに戻る", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    await addRound(credentials, "屋外リカーブ", "2026-05-01", {
      completed: true,
      shots: completedShots([10, 9]),
    });
    const indoorCompoundId = await addRound(
      credentials,
      "屋内コンパウンド",
      "2026-05-02",
      {
        completed: true,
        format: "indoor",
        bowType: "compound",
        shots: completedShots([10, 10, 10], 3, 10),
      },
    );
    await addRound(credentials, "屋内リカーブ", "2026-05-03", {
      completed: true,
      format: "indoor",
      shots: completedShots([8], 3, 10),
    });
    await addRound(credentials, "検索に混ざらない入力中", "2026-05-02", {
      format: "indoor",
    });
    const cards = page.getByRole("listitem");

    // 履歴を開き、フィルターを開いて、日付順を古い順にして適用し、古い順に並べ替える。
    await page.goto("/rounds/history");
    await expect(cards).toHaveText([
      /屋内リカーブ/,
      /屋内コンパウンド/,
      /屋外リカーブ/,
    ]);
    await openFilter(page);
    await chooseOption(page, "history-sort-date-direction", DATE_ASC);
    await applyFilter(page);
    await expect(cards).toHaveText([
      /屋外リカーブ/,
      /屋内コンパウンド/,
      /屋内リカーブ/,
    ]);

    // フィルターを開き直して、得点順を高い順、種別を屋内にして適用し、一致する2件だけを得点順に表示する。
    await openFilter(page);
    await chooseOption(page, "history-sort-score-direction", SCORE_DESC);
    await chooseOption(
      page,
      "history-filter-format",
      roundsText("formatOption.indoor"),
    );
    await page.getByTestId("history-filter-dateFrom").fill("2026-05-02");
    await page.getByTestId("history-filter-dateTo").fill("2026-05-03");
    await applyFilter(page);
    await expect(cards).toHaveText([/屋内コンパウンド/, /屋内リカーブ/]);

    // 再読み込みしても、入力値が保たれ、パネルは閉じている。
    await page.reload();
    await expect(cards).toHaveText([/屋内コンパウンド/, /屋内リカーブ/]);
    await expect(
      page.getByRole("region", { name: roundsText("historyFilterTitle") }),
    ).toBeHidden();
    await openFilter(page);
    await expect(page.getByTestId("history-sort-score-direction")).toHaveText(
      SCORE_DESC,
    );
    await expect(page.getByTestId("history-filter-format")).toHaveText(
      roundsText("formatOption.indoor"),
    );
    await page.getByTestId("history-controls-toggle").click();

    // 1件の詳細を開き、戻って履歴へ移っても、条件が保たれる。
    await page.getByRole("link", { name: /屋内コンパウンド/ }).click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${indoorCompoundId}`));
    await waitForHydration(page);
    await page.getByRole("link", { name: roundsText("back") }).click();
    await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
    await expect(cards).toHaveText([/屋内コンパウンド/, /屋内リカーブ/]);
    await expect(
      page.getByRole("region", { name: roundsText("historyFilterTitle") }),
    ).toBeHidden();

    // フィルターを開いてリセットし、適用すると、3件が実施日の新しい順に戻る。
    await openFilter(page);
    await page
      .getByTestId("history-controls-reset")
      .filter({ visible: true })
      .click();
    await applyFilter(page);
    await expect(cards).toHaveText([
      /屋内リカーブ/,
      /屋内コンパウンド/,
      /屋外リカーブ/,
    ]);
  });

  it("区分と天気で絞り込むと、未設定のラウンドが出ず、条件のタグで外せる", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    // 区分と天気の組が1つずつ違う4件を、実施日の古い順に作る。名前は区分・天気の表示名を含まない。
    await addRound(credentials, "甲", "2026-05-01", {
      completed: true,
      category: "match",
      weather: "light_rain",
    });
    await addRound(credentials, "乙", "2026-05-02", {
      completed: true,
      category: "match",
    });
    await addRound(credentials, "丙", "2026-05-03", {
      completed: true,
      weather: "light_rain",
    });
    await addRound(credentials, "丁", "2026-05-04", {
      completed: true,
      weather: "rain",
    });
    const cards = page.getByRole("listitem");
    const match = roundsText("categoryOption.match");
    const lightRain = roundsText("weatherOption.light_rain");
    const rain = roundsText("weatherOption.rain");
    // 条件のタグの「×」。名前はどのタグも同じため、並ぶタグの文字で選ぶ。
    const tagRemove = (tag: string) =>
      page.locator(`xpath=//button[parent::*[normalize-space(.)='${tag}']]`);

    // 履歴を開くと、練習と試合の区分が日付の隣に、設定のあるラウンドだけに天気が表示される。
    await page.goto("/rounds/history");
    await expect(cards).toHaveText([/丁/, /丙/, /乙/, /甲/]);
    await expect(cards.nth(0)).toContainText(rain);
    await expect(cards.nth(0)).not.toContainText(match);
    await expect(cards.nth(0)).toContainText(
      roundsText("categoryOption.practice"),
    );
    await expect(cards.nth(1)).toContainText(lightRain);
    await expect(cards.nth(1)).not.toContainText(match);
    await expect(cards.nth(2)).toContainText(match);
    await expect(cards.nth(2)).not.toContainText(lightRain);
    await expect(cards.nth(3)).toContainText(match);
    await expect(cards.nth(3)).toContainText(lightRain);

    // フィルターを開いて、区分=試合、天気=小雨を選んで検索すると、一致する1件だけが表示され、条件のタグに2つが出る。
    await openFilter(page);
    await chooseOption(page, "history-filter-category", match);
    await chooseOption(page, "history-filter-weather", lightRain);
    await applyFilter(page);
    await expect(cards).toHaveText([/甲/]);
    await expect(tagRemove(match)).toBeVisible();
    await expect(tagRemove(lightRain)).toBeVisible();

    // 天気のタグの「×」で天気を外すと、試合の2件(天気が未設定の乙を含む)が表示される。
    await openFilter(page);
    await tagRemove(lightRain).click();
    await expect(cards).toHaveText([/乙/, /甲/]);
  });

  it("完了したラウンドを距離の構成と的で絞り込むと、射つ順と個数と的が一致するラウンドだけが表示される", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    // 屋外の形(各距離6エンド×6射)で、距離の構成だけが違う5件を作る。
    const round = (distance: number, targetFaceId = LARGE_FACE_ID) => ({
      distance,
      totalEnds: 6,
      arrowsPerEnd: 6,
      targetFaceId,
    });
    const rounds = [
      { name: "五十から三十", date: "2026-05-01", distances: [50, 30] },
      { name: "三十から五十", date: "2026-05-02", distances: [30, 50] },
      { name: "五十だけ", date: "2026-05-03", distances: [50] },
      {
        name: "五十から三十を2つ",
        date: "2026-05-04",
        distances: [50, 30, 30],
      },
    ];
    for (const { name, date, distances } of rounds) {
      await addRound(credentials, name, date, {
        completed: true,
        distances: distances.map((distance) => round(distance)),
      });
    }
    await addRound(credentials, "的違いの五十", "2026-05-05", {
      completed: true,
      distances: [round(50, SMALL_FACE_ID)],
    });
    const cards = page.getByRole("listitem");
    const summaries = page.getByTestId(/^history-filter-distance-\d+$/);
    const confirmDistance = page.getByTestId("history-distance-dialog-confirm");
    // 「距離を追加」のダイアログで距離を入れて追加し、閉じるまで待つ。
    const addDistance = async (value: string) => {
      await page.getByTestId("history-filter-distance-add").click();
      await page.getByTestId("history-distance-dialog-distance").fill(value);
      await confirmDistance.click();
      await expect(confirmDistance).toHaveCount(0);
    };
    // 要約を押して開いたダイアログで、その行を削除する。
    const deleteDistance = async (index: number) => {
      await summaries.nth(index).click();
      await page.getByTestId("history-distance-dialog-delete").click();
      await expect(confirmDistance).toHaveCount(0);
    };

    // 履歴を開くと5件が実施日の新しい順に表示される。
    await page.goto("/rounds/history");
    await expect(cards).toHaveText([
      /的違いの五十/,
      /五十から三十を2つ/,
      /五十だけ/,
      /三十から五十/,
      /五十から三十/,
    ]);

    // 「距離を追加」で50と30を追加して適用すると、50m→30mの順で2行のラウンドだけが表示される(個数の違う50m→30m→30mは表示されない)。
    await openFilter(page);
    await addDistance("50");
    await addDistance("30");
    await expect(summaries).toHaveCount(2);
    await applyFilter(page);
    await expect(cards).toHaveText([/五十から三十/]);

    // 30mの行を削除して50mだけにして適用すると、50mの1行のラウンドが表示される。
    await openFilter(page);
    await deleteDistance(1);
    await applyFilter(page);
    await expect(cards).toHaveText([/的違いの五十/, /五十だけ/]);

    // 的を選んで適用すると、その的のラウンドだけに絞られる。的の一覧は端末に保存済みであることを待ち、パネルを開き直して読み込む。
    await expectRoundBasesFetched(page);
    await openFilter(page);
    await summaries.nth(0).click();
    const targetButton = page.getByTestId("history-distance-dialog-target");
    await targetButton.click();
    await page.getByTestId(`target-face-option-${LARGE_FACE_ID}`).click();
    await expect(targetButton).toHaveAccessibleName(
      roundsText("historyFilterTarget"),
    );
    await expect(targetButton).toContainText(
      roundsText("targetFaceSize", { size: "122" }),
    );
    await confirmDistance.click();
    await expect(confirmDistance).toHaveCount(0);
    await applyFilter(page);
    await expect(cards).toHaveText([/五十だけ/]);
  });

  it("距離単位に切り替えると、完了したラウンドの距離が小計付きで1件ずつ表示され、得点順で並び、距離の行で絞り込める", async ({
    page,
  }) => {
    const credentials = await createPreparedUser(page, "e2e-history");
    // 全距離を完射し、小計は最初の1本と残りのMで作る。ラウンドの合計点(13、14、2)とは違う値にする。
    const fiftyThirtyId = await addRound(
      credentials,
      "五十から三十",
      "2026-05-01",
      {
        completed: true,
        distances: outdoorDistances(50, 30),
        shots: [
          ...completedShots([9], 6, 6, 0),
          ...completedShots([4], 6, 6, 1),
        ],
      },
    );
    await addRound(credentials, "七十から五十", "2026-05-02", {
      completed: true,
      distances: outdoorDistances(70, 50),
      shots: [...completedShots([6], 6, 6, 0), ...completedShots([8], 6, 6, 1)],
    });
    await addRound(credentials, "五十だけ", "2026-05-03", {
      completed: true,
      distances: outdoorDistances(50),
      shots: completedShots([2], 6, 6),
    });
    await addRound(credentials, "入力中の五十", "2026-05-04", {
      distances: outdoorDistances(50),
      shots: [{ scoreStr: "10", scoreInt: 10 }],
    });
    const requests = trackHistoryRpcRequests(page);
    const cards = page.getByRole("listitem");

    // 履歴を開いてラウンド単位の表示を確かめ、距離単位へ切り替える。
    await page.goto("/rounds/history");
    await expect(cards).toHaveText([
      /五十だけ/,
      /七十から五十/,
      /五十から三十/,
    ]);
    await openFilter(page);
    await page.getByTestId("history-unit-distance").click();
    await applyFilter(page);
    await expect(cards).toHaveText([
      distanceCard("五十だけ", "2026-05-03", 50, 2),
      distanceCard("七十から五十", "2026-05-02", 70, 6),
      distanceCard("七十から五十", "2026-05-02", 50, 8),
      distanceCard("五十から三十", "2026-05-01", 50, 9),
      distanceCard("五十から三十", "2026-05-01", 30, 4),
    ]);
    expect(requests.distances()).toBe(1);
    expect(requests.rounds()).toBe(1);

    // 得点の高い順に並べ替えると、小計の大きい順に並ぶ。
    await openFilter(page);
    await chooseOption(page, "history-sort-score-direction", SCORE_DESC);
    await applyFilter(page);
    await expect(cards).toHaveText([
      distanceCard("五十から三十", "2026-05-01", 50, 9),
      distanceCard("七十から五十", "2026-05-02", 50, 8),
      distanceCard("七十から五十", "2026-05-02", 70, 6),
      distanceCard("五十から三十", "2026-05-01", 30, 4),
      distanceCard("五十だけ", "2026-05-03", 50, 2),
    ]);

    // 距離の行に50mを指定すると、ラウンドの構成によらず50mの距離だけが表示される。
    await openFilter(page);
    await page.getByTestId("history-filter-distance-select").click();
    await page.getByTestId("history-distance-dialog-distance").fill("50");
    await page.getByTestId("history-distance-dialog-confirm").click();
    await expect(
      page.getByTestId("history-distance-dialog-confirm"),
    ).toHaveCount(0);
    await applyFilter(page);
    await expect(cards).toHaveText([
      distanceCard("五十から三十", "2026-05-01", 50, 9),
      distanceCard("七十から五十", "2026-05-02", 50, 8),
      distanceCard("五十だけ", "2026-05-03", 50, 2),
    ]);
    expect(requests.rounds()).toBe(1);

    // 構成をまたいで見つかった50mのカードから、そのラウンドの詳細へ進む。
    await page.getByRole("link", { name: /五十から三十/ }).click();
    await expect(page).toHaveURL(new RegExp(`/rounds/${fiftyThirtyId}`));
    await waitForHydration(page);
  });

  test("オフラインで入力を完了するとホームから消えて履歴にも出ず、オンラインに戻って同期された後に履歴を開くと1件だけ表示される", async ({
    page,
    context,
  }) => {
    // 入力中のラウンドが2件あるホームを開く。
    const suffix = `${Date.now()}`;
    const credentials = await signInFreshUser(page, "e2e-history");
    const completingName = `完了にする-${suffix}`;
    const remainingName = `残る-${suffix}`;
    const completingId = await addRound(
      credentials,
      completingName,
      "2026-03-01",
    );
    await addRound(credentials, remainingName, "2026-02-01");
    await page.goto("/rounds");
    await expect(page.getByText(remainingName)).toBeVisible();

    // 1件をラウンド詳細で開き、オフラインで入力を完了してホームへ移る。
    await page.getByText(completingName).click();
    // 水和の待ちはホームでも成立し、遷移の前にService Workerの待ちが読み込み直すと遷移が失われるため、詳細のURLを先に待つ。
    await expect(page).toHaveURL(`/rounds/${completingId}`);
    await waitForHydration(page);
    await waitForServiceWorkerControl(page);
    await expect(page.getByTestId("distance-summary-1")).toBeVisible();
    await expectRoundBasesFetched(page, { roundIds: [completingId] });
    await expect(page.getByTestId("complete-round-button")).toBeEnabled();
    await goOffline(context);
    await page.getByTestId("complete-round-button").click();
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page).toHaveURL(/\/rounds$/);
    await expect(page.getByText(remainingName)).toBeVisible();
    await expect(page.getByText(completingName)).toHaveCount(0);

    // オンラインに戻り、完了がサーバーへ届くのを待ってから、履歴に1件だけ出るのを確かめる。
    await comeBackOnline(context, page);
    const { supabase } = await openOtherDevice(credentials.email);
    await expect
      .poll(async () => (await getRoundRow(supabase, completingId)).status, {
        timeout: 15_000,
      })
      .toBe("completed");
    await page
      .getByRole("link", { name: navigationText("leftPanelHistory") })
      .click();
    await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
    await expect(page.getByText(completingName)).toHaveCount(1);
    await expect(page.getByText(remainingName)).toHaveCount(0);
  });
  // 1ページは固定の件数(HISTORY_PAGE_SIZE、50件)。続きの自動の取得は、末尾がスクロールの入れ物の下端から入れ物の高さ分の距離に入ると始まり、最初の表示の末尾(50件分の高さ)はその距離から離れている。
  test.describe("ページ送り", () => {
    test.setTimeout(120_000);

    it("1ページを越える完了したラウンドは、最初は一部だけ表示され、末尾までスクロールすると続きが重複なく表示され、続きのラウンドの詳細から戻るリンクで戻ると、取得し直さずに全件が残る", async ({
      page,
    }) => {
      const credentials = await createPreparedUser(page, "e2e-history");
      await addCompletedRounds(credentials, "続き", OVER_ONE_PAGE);
      const cards = page.getByRole("listitem");
      const requests = trackHistoryRpcRequests(page);

      // 履歴を開くと、最初は全件でなく一部だけが表示される。
      await page.goto("/rounds/history");
      await expect(cards.first()).toBeVisible();
      expect(await cards.count()).toBeLessThan(OVER_ONE_PAGE);
      await expect(page.getByText(roundsText("historyEnd"))).toHaveCount(0);

      // 末尾までスクロールすると、続きが取得されて全件が重複なく並び、以上の文言が出る。
      await scrollToHistoryEnd(page);
      await expect(cards).toHaveCount(OVER_ONE_PAGE);
      const texts = await cards.allTextContents();
      expect(new Set(texts).size).toBe(OVER_ONE_PAGE);
      // 以上の文言が出た後は、続きを取得しない。
      const listed = requests.rounds();

      // 続きで表示された最も古いラウンドの詳細を開き、戻るリンクで履歴へ戻ると、全件が残る。
      await page.getByRole("link", { name: /続き-00/ }).click();
      await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]{36}/);
      await waitForHydration(page);
      await page.getByRole("link", { name: roundsText("back") }).click();
      await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
      await expect(cards).toHaveCount(OVER_ONE_PAGE);

      // 距離単位で検索する。その取得より先に始まるはずの、戻ったときの取得は無い。
      await openFilter(page);
      await page.getByTestId("history-unit-distance").click();
      const distancesListed = page.waitForResponse(/\/rpc\/distances_list/);
      await applyFilter(page);
      await distancesListed;
      expect(requests.rounds()).toBe(listed);
    });

    it("距離単位でも、1ページを越える件は、末尾までスクロールすると続きが距離ごとに重複なく表示され、最後に以上の文言が表示される", async ({
      page,
    }) => {
      const credentials = await createPreparedUser(page, "e2e-history");
      // 4距離のラウンド14件で56件。1ページは50件のため、ページの境界が同じラウンドの距離の途中に来る。
      const names = Array.from(
        { length: 14 },
        (_, i) => `距離ページ-${String(i).padStart(2, "0")}`,
      );
      await Promise.all(
        names.map((name, i) =>
          addRound(
            credentials,
            name,
            `2026-04-${String(1 + i).padStart(2, "0")}`,
            {
              completed: true,
              distances: outdoorDistances(70, 60, 50, 30),
            },
          ),
        ),
      );
      const cards = page.getByRole("listitem");

      // 距離単位で履歴を開くと、最初は全件でなく一部だけが表示される。
      await page.goto("/rounds/history");
      await openFilter(page);
      await page.getByTestId("history-unit-distance").click();
      await applyFilter(page);
      await expect(cards.first()).toBeVisible();
      expect(await cards.count()).toBeLessThan(56);
      await expect(page.getByText(roundsText("historyEnd"))).toHaveCount(0);

      // 末尾までスクロールすると、続きが取得されて56件が重複なく並び、以上の文言が出る。
      await scrollToHistoryEnd(page);
      await expect(cards).toHaveCount(56);
      const texts = await cards.allTextContents();
      expect(new Set(texts).size).toBe(56);
      for (const name of names) {
        await expect(cards.filter({ hasText: name })).toHaveCount(4);
      }
    });

    it("履歴で完了したラウンドを削除すると、どのページにも表示されない", async ({
      page,
    }) => {
      const credentials = await createPreparedUser(page, "e2e-history");
      await addCompletedRounds(credentials, "削除", OVER_ONE_PAGE);
      const newest = `削除-${OVER_ONE_PAGE - 1}`;
      await page.goto("/rounds/history");
      const first = page.getByRole("listitem").first();
      await expect(first).toContainText(newest);

      // 先頭のカードのメニューから削除する。
      await first.getByTestId("round-menu-trigger").click();
      await page.getByTestId("round-delete").click();
      await page.getByTestId("confirm-dialog-confirm").click();

      // 末尾までスクロールしても、削除したラウンドは出ない。
      await scrollToHistoryEnd(page);
      await expect(page.getByRole("listitem")).toHaveCount(OVER_ONE_PAGE - 1);
      await expect(page.getByText(newest)).toHaveCount(0);
    });
  });
});
