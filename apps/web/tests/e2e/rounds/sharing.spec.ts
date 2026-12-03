import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { createConfirmedUser } from "../helpers/auth";
import {
  addRound,
  type Credentials,
  signInFreshUser,
} from "../helpers/round-fixtures";
import { signInAsTestUser } from "../helpers/rounds";

const roundsText = translatorFor("rounds");

test.use({ storageState: { cookies: [], origins: [] } });

// 公開APIで、2人の名前を決め、1人目が作ったチームへ2人目が招待コードで加入する。
async function joinSameTeam(owner: Credentials, member: Credentials) {
  const [first, second] = await Promise.all(
    [owner, member].map(async ({ email, password }) => {
      const client = await signInAsTestUser(email, password);
      const { error } = await client.supabase
        .from("users")
        .update({ name: email })
        .eq("id", client.userId);
      expect(error).toBeNull();
      return client;
    }),
  );
  const team = await first.supabase.rpc("create_team", {
    p_id: crypto.randomUUID(),
    p_name: "共有",
  });
  expect(team.error).toBeNull();
  const code = await first.supabase.rpc("issue_team_invite_code", {
    p_team_id: team.data,
  });
  expect(code.error).toBeNull();
  const joined = await second.supabase.rpc("join_team", {
    p_invite_code: code.data,
  });
  expect(joined.error).toBeNull();
  return second.supabase;
}

// 利用者の、入力中と完了のラウンドを1件ずつ作る。
async function addRounds(credentials: Credentials, label: string) {
  const inProgress = `${label}入力中-${randomUUID()}`;
  const completed = `${label}完了-${randomUUID()}`;
  const inProgressId = await addRound(credentials, inProgress, "2026-08-24");
  const completedId = await addRound(credentials, completed, "2026-08-23", {
    completed: true,
  });
  return { inProgress, completed, inProgressId, completedId };
}

// 画面が受けた、`rounds`の取得の応答の本文を集める。
function collectRoundResponses(page: Page) {
  const bodies: string[] = [];
  page.on("response", async (response) => {
    // 画面の通信は同じオリジンの中継を通るため、パスの末尾で見分ける。
    if (!new URL(response.url()).pathname.endsWith("/rest/v1/rounds")) return;
    // 画面を移ると本文を読めない応答があり、その分は集めない。
    bodies.push(await response.text().catch(() => ""));
  });
  return bodies;
}

test("同じチームの人のラウンドがあっても、ホームと点数一覧には自分のラウンドだけが表示され、相手のラウンドをURLで開くと見つからず、ホームにも出ない", async ({
  page,
}) => {
  const received = collectRoundResponses(page);
  // 同じチームの2人がそれぞれ入力中と完了のラウンドを持つ状態で、片方が画面にサインインする。
  const viewer = await signInFreshUser(page, "sharing-viewer");
  const other = {
    email: `sharing-other-${randomUUID()}@aims.test`,
    password: "password-e2e-sharing",
  };
  await createConfirmedUser(other);
  const viewerClient = await joinSameTeam(other, viewer);
  const theirs = await addRounds(other, "相手の");
  const mine = await addRounds(viewer, "自分の");
  // 画面の利用者は、チームを通して相手のラウンドを読める。
  const readable = await viewerClient
    .from("rounds")
    .select("id")
    .eq("id", theirs.inProgressId);
  expect(readable.data).toEqual([{ id: theirs.inProgressId }]);

  // ホームには自分の入力中のラウンドだけが表示される。
  await page.goto("/rounds");
  await expect(page.getByText(mine.inProgress)).toBeVisible();
  await expect
    .poll(() => received.some((body) => body.includes(mine.inProgressId)))
    .toBe(true);
  await expect(page.getByText(theirs.inProgress)).toHaveCount(0);

  // 点数一覧には自分の完了のラウンドだけが表示される。
  await page.goto("/rounds/history");
  await expect(page.getByText(mine.completed)).toBeVisible();
  await expect(page.getByText(theirs.completed)).toHaveCount(0);

  // 相手の入力中のラウンドをURLで開くと、見つからない表示になる。
  await page.goto(`/rounds/${theirs.inProgressId}`);
  await expect(page.getByText(roundsText("detailNotFound"))).toBeVisible();

  // 「戻る」でホームへ戻っても、相手のラウンドは出ず、画面が受けた取得の応答にも含まれない。
  await page.getByRole("link", { name: roundsText("back") }).click();
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByText(mine.inProgress)).toBeVisible();
  await expect(page.getByText(theirs.inProgress)).toHaveCount(0);
  expect(received.filter((body) => body.includes(theirs.inProgressId))).toEqual(
    [],
  );
});
