import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { waitForHydration } from "../helpers/auth";
import { searchWithTeam } from "../helpers/history-filter";
import { addOwner } from "../helpers/local-db";
import {
  addRound,
  type Credentials,
  createPreparedUser,
} from "../helpers/round-fixtures";
import { signInAsTestUser } from "../helpers/rounds";
import { createOtherUser, createTeam, nameUser } from "../helpers/teams";

const roundsText = translatorFor("rounds");

test.use({ storageState: { cookies: [], origins: [] } });

// 同じチームの2人。`viewer`は画面の利用者で、`mate`は仲間。
async function prepareTeammates(page: Page) {
  const viewer = await createPreparedUser(page, "e2e-sharing-viewer");
  const mate = await createOtherUser("e2e-sharing-mate");
  await nameUser(viewer, "佐藤");
  await nameUser(mate, "鈴木");
  await createTeam(mate, "共有", [viewer]);
  return { viewer, mate };
}

// 10点と9点を記録したラウンドを作る。
async function addScoredRound(
  credentials: Credentials,
  label: string,
  completed: boolean,
) {
  const name = `${label}-${randomUUID()}`;
  const id = await addRound(credentials, name, "2026-08-24", {
    completed,
    shots: [
      { scoreStr: "10", scoreInt: 10 },
      { scoreStr: "9", scoreInt: 9 },
    ],
  });
  return { name, id };
}

// 画面が受けた、ラウンドの取得と点数一覧の取得の応答の本文を集める。
function collectRoundResponses(page: Page) {
  const bodies: string[] = [];
  page.on("response", async (response) => {
    // 画面の通信は同じオリジンの中継を通るため、パスの末尾で見分ける。
    const { pathname } = new URL(response.url());
    if (!/\/rest\/v1\/(rounds|rpc\/(rounds_list|owned_rounds))$/.test(pathname))
      return;
    // 画面を移ると本文を読めない応答があり、その分は集めない。
    bodies.push(await response.text().catch(() => ""));
  });
  return bodies;
}

type HeldRound = {
  id: string;
  owners: {
    user_id: string;
    shooter_number: number | null;
    users: { name: string | null };
  }[];
};

// 応答のうち、指定したラウンドの所有者を、名前の順に並べる。
function ownersOf(rounds: HeldRound[], roundId: string, viewerId: string) {
  return rounds
    .find((round) => round.id === roundId)
    ?.owners.map((owner) => ({
      name: owner.users.name,
      shooterNumber: owner.shooter_number,
      isViewer: owner.user_id === viewerId,
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ja"));
}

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

test("共有中の入力中のラウンドをホームのカードから抜けると、一覧にとどまってカードが消え、再読み込み後も出ない", async ({
  page,
}) => {
  // 仲間の入力中のラウンドの所有者に自分を加え、自分だけのラウンドも用意する。所有者の追加はDBへ直接行う。
  const received = collectRoundResponses(page);
  const { viewer, mate } = await prepareTeammates(page);
  const shared = await addScoredRound(mate, "共有の入力中", false);
  const mine = await addScoredRound(viewer, "自分の入力中", false);
  const { supabase, userId } = await signInAsTestUser(
    viewer.email,
    viewer.password,
  );
  await supabase.auth.stopAutoRefresh();
  await addOwner({ roundId: shared.id, userId });

  // ホームを開くと、端末の保持の取得の応答は、共有中のラウンドの所有者の全員を番号と名前とともに返す。
  const held = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/rest/v1/rpc/owned_rounds"),
  );
  await page.goto("/rounds");
  await waitForHydration(page);
  expect(ownersOf(await (await held).json(), shared.id, userId)).toEqual([
    { name: "佐藤", shooterNumber: null, isViewer: true },
    { name: "鈴木", shooterNumber: 1, isViewer: false },
  ]);

  // 共有中のラウンドのカードのメニューを開くと、削除が無く「ラウンドから抜ける」がある。
  const sharedCard = page
    .getByRole("listitem")
    .filter({ hasText: shared.name });
  await sharedCard.getByTestId("round-menu-trigger").click();
  await expect(page.getByTestId("round-leave")).toBeVisible();
  await expect(page.getByTestId("round-delete")).toHaveCount(0);
  await page.getByTestId("round-leave").click();

  // 確認すると、ホームにとどまってカードが消える。
  const left = page.waitForResponse("**/rest/v1/rpc/leave_round");
  await page
    .getByRole("button", {
      name: roundsText("membersLeaveSubmit"),
      exact: true,
    })
    .click();
  expect((await left).ok()).toBe(true);
  // 開いている確認のダイアログは背後を支援技術から隠すため、役割でなく文字で数える。
  await expect(page.getByText(shared.name)).toHaveCount(0);
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByText(mine.name)).toBeVisible();

  // 再読み込みして取り直した後も、抜けたラウンドは出ない。
  received.length = 0;
  await page.reload();
  await waitForHydration(page);
  await expect
    .poll(() => received.some((body) => body.includes(mine.id)))
    .toBe(true);
  await expect(page.getByText(mine.name)).toBeVisible();
  await expect(page.getByText(shared.name)).toHaveCount(0);
});
