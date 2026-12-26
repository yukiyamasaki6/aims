import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "./fixtures";
import {
  CASE_USER_STATE_PATH,
  getCaseUserEmail,
  waitForHydration,
} from "./helpers/auth";
import { expectMoveLine, expectNoMoveLine } from "./helpers/move-line";
import { homeHeading } from "./helpers/settings";
import { createTeam, nameUser } from "./helpers/teams";

const introductionText = translatorFor("introduction");
const navigationText = translatorFor("navigation");
const roundsText = translatorFor("rounds");

test.use({ storageState: CASE_USER_STATE_PATH });

test("ラウンドの開始画面でレフトパネルのAIMSロゴを押すと、紹介画面へ移動する", async ({
  page,
}) => {
  await page.goto("/rounds/new");
  await waitForHydration(page);

  await page.getByRole("link", { name: "AIMS" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: introductionText("catch") }),
  ).toBeVisible();
});

// チームの詳細の取得を、放す関数を呼ぶまで返さない。
async function holdTeam(page: Page, teamId: string) {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(
    (url) =>
      url.pathname.endsWith("/rest/v1/teams") &&
      url.searchParams.get("id") === `eq.${teamId}`,
    async (route) => {
      await promise;
      await route.continue();
    },
  );
  return resolve;
}

test("チームの内容が届くまで元の画面と待ちの線が見え、届くと移り、待つ間に別の画面へ移ると待っていたチームへは移らず、戻るにも残らない", async ({
  page,
}) => {
  const user = { email: getCaseUserEmail() };
  await nameUser(user, "佐藤");
  const teamA = await createTeam(user, "朝練");
  const teamB = await createTeam(user, "夜練");
  const releaseA = await holdTeam(page, teamA.teamId);
  const releaseB = await holdTeam(page, teamB.teamId);
  const panel = page.getByRole("complementary");
  const link = (name: string) => panel.getByRole("link", { name, exact: true });
  const heading = (name: string) =>
    page.getByRole("heading", { level: 1 }).filter({ hasText: name });
  await page.goto("/rounds");
  await waitForHydration(page);

  // チームAを押すと、応答が届くまでホームと待ちの線が見える。
  await link("朝練").click();
  await expectMoveLine(page);
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(homeHeading(page)).toBeVisible();

  // 応答が届くと、チームAに着き、線が消える。
  releaseA();
  await expect(page).toHaveURL(new RegExp(`/teams/${teamA.teamId}$`));
  await expect(heading("朝練")).toBeVisible();
  await expectNoMoveLine(page);

  // チームBの応答を待つ間に点数一覧を押すと、点数一覧に着き、チームBの応答が後から届いても留まる。
  const requestedB = page.waitForRequest((request) =>
    request.url().includes(`eq.${teamB.teamId}`),
  );
  await link("夜練").click();
  await requestedB;
  await link(navigationText("leftPanelHistory")).click();
  await expect(page).toHaveURL(/\/rounds\/history/);
  await expect(heading(roundsText("historyTitle"))).toBeVisible();
  const respondedB = page.waitForResponse((response) =>
    response.url().includes(`eq.${teamB.teamId}`),
  );
  releaseB();
  await (await respondedB).finished();
  await expect(heading(roundsText("historyTitle"))).toBeVisible();
  await expect(page).toHaveURL(/\/rounds\/history/);

  // ブラウザの戻るは、チームAに着く。
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/teams/${teamA.teamId}$`));
  await expect(heading("朝練")).toBeVisible();
});
