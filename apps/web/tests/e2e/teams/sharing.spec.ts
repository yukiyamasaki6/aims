import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { searchWithTeam } from "../helpers/history-filter";
import { signInAsTestUser } from "../helpers/rounds";
import {
  addScoredRound,
  collectRoundResponses,
  prepareTeammates,
} from "../helpers/team-rounds";

const roundsText = translatorFor("rounds");

test.use({ storageState: { cookies: [], origins: [] } });

// 読むだけの詳細: 合計と点が出て、ラウンド名は文字で、ラウンドのメニューがなく、マスを押してもテンキーが出ない。
async function expectReadOnlyDetail(page: Page, name: string) {
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByTestId("round-name-display")).toHaveCount(0);
  await expect(
    page.getByText(roundsText("roundTotal", { total: "19" })),
  ).toBeVisible();
  await expect(page.getByTestId("shot-cell-1-1-1")).toHaveText("10");
  await expect(page.getByTestId("shot-cell-1-1-2")).toHaveText("9");
  await expect(page.getByTestId("round-menu-trigger")).toHaveCount(0);
  // 読むだけのマスは無効のため、有効になるのを待たずに押す。
  await page.getByTestId("shot-cell-1-1-3").click({ force: true });
  await expect(page.getByTestId("score-button-10")).toHaveCount(0);
}

test("同じチームの人の完了ラウンドが点数一覧に名前付きでメニューなしで出て、押すと読むだけの詳細が表示される", async ({
  page,
}) => {
  const { viewer, mate } = await prepareTeammates(page);
  const theirs = await addScoredRound(mate, "相手の完了", true);
  const mine = await addScoredRound(viewer, "自分の完了", true);

  // 点数一覧を開くと、既定では仲間のラウンドは出ない。
  await page.goto("/rounds/history");
  await expect(page.getByText(mine.name)).toBeVisible();
  await expect(page.getByText(theirs.name)).toHaveCount(0);

  // チームを選んで検索すると、仲間のカードは名前付きでメニューがなく、自分のカードにはメニューがある。
  await searchWithTeam(page, "共有");
  const theirCard = page.getByRole("listitem").filter({ hasText: theirs.name });
  const myCard = page.getByRole("listitem").filter({ hasText: mine.name });
  await expect(theirCard).toContainText("鈴木");
  await expect(theirCard.getByTestId("round-menu-trigger")).toHaveCount(0);
  await expect(myCard.getByTestId("round-menu-trigger")).toBeVisible();

  // 仲間のカードを押して、読むだけの詳細を確かめる。
  await theirCard.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/rounds/${theirs.id}`));
  await expectReadOnlyDetail(page, theirs.name);
});

test("同じチームの人の入力中のラウンドは点数一覧とホームに出ず、URLで開くと読むだけで表示され、ホームへ戻っても出ない", async ({
  page,
}) => {
  const received = collectRoundResponses(page);
  const { viewer, mate } = await prepareTeammates(page);
  const theirs = await addScoredRound(mate, "相手の入力中", false);
  const myInProgress = await addScoredRound(viewer, "自分の入力中", false);
  const myCompleted = await addScoredRound(viewer, "自分の完了", true);

  // ホームには自分の入力中のラウンドだけが表示される。
  await page.goto("/rounds");
  await expect(page.getByText(myInProgress.name)).toBeVisible();
  await expect
    .poll(() => received.some((body) => body.includes(myInProgress.id)))
    .toBe(true);
  await expect(page.getByText(theirs.name)).toHaveCount(0);

  // チームを選んだ点数一覧にも相手の入力中のラウンドが出ず、詳細を開く前の応答にも含まれない。
  await page.goto("/rounds/history");
  await expect(page.getByText(myCompleted.name)).toBeVisible();
  await searchWithTeam(page, "共有");
  await expect(page.getByText(myCompleted.name)).toBeVisible();
  await expect(page.getByText(theirs.name)).toHaveCount(0);
  await expect
    .poll(() => received.some((body) => body.includes(myCompleted.id)))
    .toBe(true);
  expect(received.filter((body) => body.includes(theirs.id))).toEqual([]);

  // 相手の入力中のラウンドをURLで開くと、読むだけで表示される。
  await page.goto(`/rounds/${theirs.id}`);
  await expectReadOnlyDetail(page, theirs.name);

  // 「戻る」でホームへ戻っても、相手のラウンドは出ない。
  await page.getByRole("link", { name: roundsText("back") }).click();
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByText(myInProgress.name)).toBeVisible();
  await expect(page.getByText(theirs.name)).toHaveCount(0);
});

test("仲間のラウンドがあっても、非公開スキーマの仲間のラウンドの一覧は、公開APIから要求すると拒否される", async ({
  page,
}) => {
  const { viewer, mate } = await prepareTeammates(page);
  await addScoredRound(mate, "相手の完了", true);
  const { supabase } = await signInAsTestUser(viewer.email, viewer.password);
  const { data } = await supabase.auth.getSession();

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/team_rounds?select=round_id`,
    {
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
        authorization: `Bearer ${data.session?.access_token}`,
        "accept-profile": "private",
      },
    },
  );
  await supabase.auth.stopAutoRefresh();

  expect([response.status, (await response.json()).code]).toEqual([
    406,
    "PGRST106",
  ]);
});
