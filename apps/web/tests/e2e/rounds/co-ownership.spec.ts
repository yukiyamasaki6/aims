import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_PATH, roundPath } from "@/routes";
import { expect, test } from "../fixtures";
import { createConfirmedUser, waitForHydration } from "../helpers/auth";
import { resetOtpSendInterval } from "../helpers/auth-db";
import { addOwner, withLocalDb } from "../helpers/local-db";
import { getOtpCodeFromMailpit, mailIds } from "../helpers/mailpit";
import { addRound, createPreparedUser } from "../helpers/round-fixtures";
import { editRoundName, roundName } from "../helpers/round-name";
import { signInAsTestUser } from "../helpers/rounds";
import {
  addScoredRound,
  collectRoundResponses,
  prepareTeammates,
} from "../helpers/team-rounds";
import { createTeam, nameUser } from "../helpers/teams";
import { waitForTurnstileToken } from "../helpers/turnstile";

const roundsText = translatorFor("rounds");
const invitationText = translatorFor("invitation");
const profileText = translatorFor("profile");
const authText = translatorFor("auth");

test.use({ storageState: { cookies: [], origins: [] } });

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

test("共有中の入力中のラウンドをホームのカードから記録を複製して抜けると、一覧にとどまって自分だけの新しいラウンドに置き換わり、再読み込み後も同じ", async ({
  page,
}) => {
  // 仲間の入力中のラウンドの所有者に自分を加え、自分だけのラウンドも用意する。所有者の追加はDBへ直接行う。
  const received = collectRoundResponses(page);
  const { viewer, mate } = await prepareTeammates(page);
  const shared = await addScoredRound(mate, "共有の入力中", false);
  const mine = await addScoredRound(viewer, "自分の入力中", false);
  const { supabase, userId } = await signInAsTestUser(viewer.email);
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

  // そのまま確認すると、ホームにとどまって、同じ名前のカードが新しいラウンドのものになる。
  const split = page.waitForResponse("**/rest/v1/rpc/split_round");
  await page
    .getByRole("button", {
      name: roundsText("membersLeaveSubmit"),
      exact: true,
    })
    .click();
  const response = await split;
  expect(response.ok()).toBe(true);
  const newId: string = await response.json();
  expect(newId).not.toBe(shared.id);
  await expect(sharedCard.getByRole("link")).toHaveAttribute(
    "href",
    roundPath(newId),
  );
  await expect(sharedCard).toHaveCount(1);
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByText(mine.name)).toBeVisible();

  // 新しいカードのメニューを開くと、削除があり「ラウンドから抜ける」が無い。
  await sharedCard.getByTestId("round-menu-trigger").click();
  await expect(page.getByTestId("round-delete")).toBeVisible();
  await expect(page.getByTestId("round-leave")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 再読み込みして取り直した後も、新しいラウンドのカードだけが出る。
  received.length = 0;
  await page.reload();
  await waitForHydration(page);
  await expect
    .poll(() => received.some((body) => body.includes(mine.id)))
    .toBe(true);
  await expect(page.getByText(mine.name)).toBeVisible();
  await expect(sharedCard).toHaveCount(1);
  await expect(sharedCard.getByRole("link")).toHaveAttribute(
    "href",
    roundPath(newId),
  );
});

test("得点のある共有ラウンドの詳細から記録を複製して抜けると、同じ点数を持つ新しいラウンドの詳細へ移り、続けて入力できる", async ({
  page,
}) => {
  // 仲間のラウンドの所有者に自分を加えて、詳細を開く。所有者の追加はDBへ直接行う。
  const { viewer, mate } = await prepareTeammates(page);
  const shared = await addScoredRound(mate, "分離する詳細", false);
  const { supabase, userId } = await signInAsTestUser(viewer.email);
  await supabase.auth.stopAutoRefresh();
  await addOwner({ roundId: shared.id, userId });
  await page.goto(`/rounds/${shared.id}`);
  await waitForHydration(page);
  await expect(page.getByTestId("shot-cell-1-1-1")).toHaveText("10");

  // メニューの「ラウンドから抜ける」をそのまま確認すると、新しいラウンドの詳細へ移る。
  await page.getByTestId("round-menu-trigger").click();
  await page.getByTestId("round-leave").click();
  const split = page.waitForResponse("**/rest/v1/rpc/split_round");
  await page
    .getByRole("button", {
      name: roundsText("membersLeaveSubmit"),
      exact: true,
    })
    .click();
  const response = await split;
  expect(response.ok()).toBe(true);
  const newId: string = await response.json();
  expect(newId).not.toBe(shared.id);
  // 戻り先(ここではホーム)は、新しいラウンドの詳細へ引き継ぐ。
  await expect(page).toHaveURL(roundPath(newId, ROUNDS_PATH));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("shot-cell-1-1-1")).toHaveText("10");
  await expect(page.getByTestId("shot-cell-1-1-2")).toHaveText("9");

  // テンキーで次の点数を記録できる。
  const recorded = page.waitForResponse("**/rest/v1/rpc/record_shots");
  await page.getByTestId("score-button-9").click();
  expect((await recorded).ok()).toBe(true);
  await expect(page.getByTestId("shot-cell-1-1-3")).toHaveText("9");
});

// サインインの画面で、メールのコードを確認してサインインする。
async function signInWithMailCode(page: Page, email: string) {
  await waitForHydration(page);
  await page.getByPlaceholder("you@example.com").fill(email);
  await resetOtpSendInterval(email);
  const previous = await mailIds(email);
  await waitForTurnstileToken(page, 1);
  await page.getByRole("button", { name: authText("emailContinue") }).click();
  const otp = page.getByPlaceholder(authText("otpCodePlaceholder"));
  await expect(otp).toBeVisible();
  await otp.fill(await getOtpCodeFromMailpit(email, previous));
  await page
    .getByRole("button", { name: authText("otpVerify"), exact: true })
    .click();
}

test("招待のリンクを開いた未サインインの人が、サインインの後にラウンドを確かめ、名前を決めて参加し、無効化後も記録と名前を変更できる", async ({
  page,
  browser,
}) => {
  const ownerContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const viewerContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  try {
    // サインインの画面を通る招待された人を`page`にして、認証のチェックの代わりを効かせる。
    const ownerPage = await ownerContext.newPage();
    const viewerPage = await viewerContext.newPage();
    const owner = await createPreparedUser(ownerPage, "e2e-code-owner");
    const viewer = await createPreparedUser(viewerPage, "e2e-code-viewer");
    const joiner = {
      email: `e2e-code-joiner-${randomUUID().slice(0, 8)}@example.com`,
    };
    await createConfirmedUser(joiner);
    const roundId = await addRound(owner, "コードの共有", "2026-12-11");
    await ownerPage.goto(`/rounds/${roundId}`);
    await waitForHydration(ownerPage);
    const ownerButton = (name: string) =>
      ownerPage.getByRole("button", { name, exact: true });
    const code = ownerPage.getByTestId("invite-code");

    // 所有者が招待を開き、発行を押してユーザー名を決めると、続けて既定の期間で発行する。
    await ownerPage.getByTestId("round-menu-trigger").click();
    await ownerPage.getByTestId("round-invite-trigger").click();
    await ownerButton(invitationText("issue")).click();
    await ownerPage
      .getByRole("textbox", { name: profileText("userName") })
      .fill("佐藤");
    await ownerButton("設定して発行").click();
    await expect(
      ownerPage.getByRole("dialog", { name: profileText("setupTitle") }),
    ).toHaveCount(0);

    // コードとQRコードが出る。
    await expect(code).toBeVisible();
    await expect(
      ownerPage.getByRole("img", { name: invitationText("qrLabel") }),
    ).toBeVisible();
    const inviteCode = (await code.innerText()).replaceAll("-", "");

    // 期限が、日本時間のY/M/D H:mmで示され、DBの期限は既定の24時間後になる。
    const { rows } = await withLocalDb((db) =>
      db.query<{ expiresAt: Date }>(
        'select expires_at as "expiresAt" from public.round_invites where round_id=$1 and code=$2',
        [roundId, inviteCode],
      ),
    );
    const expiresAt = rows[0].expiresAt;
    expect(
      Math.abs(expiresAt.getTime() - (Date.now() + 24 * 60 * 60 * 1000)),
    ).toBeLessThan(5 * 60 * 1000);
    const tokyo = (date: Date, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo",
        ...options,
      }).format(date);
    await expect(
      ownerPage.getByText(
        invitationText("validUntil", {
          date: tokyo(expiresAt, {
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            hourCycle: "h23",
          }),
        }),
      ),
    ).toBeVisible();

    const invitePath = `/rounds/join?invite=${inviteCode}`;
    const link = new URL(invitePath, ownerPage.url()).href;
    await ownerPage.keyboard.press("Escape");

    // 招待された人がリンクを開き、メールのコードでサインインして、同じ参加の画面へ戻る。
    await page.goto(link);
    await expect(page).toHaveURL(/\/signin\?returnTo=/);
    await signInWithMailCode(page, joiner.email);
    await expect(page).toHaveURL(invitePath);

    // 名前を決める前に、ラウンド名・日付・所有者名が出る。
    await expect(page.getByText("コードの共有")).toBeVisible();
    await expect(page.getByText("2026-12-11")).toBeVisible();
    await expect(page.getByText("佐藤", { exact: true })).toBeVisible();

    // 参加を押してユーザー名を決めると、そのまま参加して詳細へ移る。詳細で「射手管理」が開き、閉じて再読み込みしても開かない。
    await page
      .getByRole("button", { name: invitationText("join"), exact: true })
      .click();
    await page
      .getByRole("textbox", { name: profileText("userName") })
      .fill("鈴木");
    await page
      .getByRole("button", { name: "設定して参加", exact: true })
      .click();
    await expect(page).toHaveURL(`/rounds/${roundId}`);
    const members = page.getByTestId("round-members-dialog");
    await expect(members).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(members).toHaveCount(0);
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId("score-button-9")).toBeVisible();
    await expect(members).toHaveCount(0);

    // 所有者は射手の選択肢に参加者の名前を見つける。
    await ownerPage.reload();
    await waitForHydration(ownerPage);
    await ownerPage.getByTestId("round-menu-trigger").click();
    await ownerPage.getByTestId("round-shooters").click();
    await ownerPage.getByTestId("shooter-slot-select-2").click();
    await expect(ownerPage.getByRole("option", { name: "鈴木" })).toBeVisible();
    await ownerPage.keyboard.press("Escape");
    await ownerPage.keyboard.press("Escape");
    await expect(ownerPage.getByTestId("round-members-dialog")).toHaveCount(0);

    // 所有者が招待を無効化する。
    await ownerPage.getByTestId("round-menu-trigger").click();
    await ownerPage.getByTestId("round-invite-trigger").click();
    await ownerButton(invitationText("invalidate")).click();
    await expect(ownerButton(invitationText("issue"))).toBeVisible();

    // 同じリンクは使えない表示になり、「ホームへ」でホームへ移る。
    await page.goto(link);
    await expect(page.getByText(invitationText("unmatched"))).toBeVisible();
    await page.getByRole("link", { name: roundsText("toHome") }).click();
    await expect(page).toHaveURL(/\/rounds$/);

    // 無効化の後も、参加者は点数とラウンドの名前を変更できる。
    await page.goto(`/rounds/${roundId}`);
    await waitForHydration(page);
    const recorded = page.waitForResponse("**/rest/v1/rpc/record_shots");
    await page.getByTestId("score-button-9").click();
    expect((await recorded).ok()).toBe(true);
    const configured = page.waitForResponse("**/rest/v1/rpc/update_round");
    await editRoundName(page, "参加者が変更");
    expect((await configured).ok()).toBe(true);
    await expect(roundName(page)).toContainText("参加者が変更");

    // 参加者のチームの仲間は閲覧だけで、招待が無い。
    await nameUser(viewer, "田中");
    await createTeam(joiner, "参加者のチーム", [viewer]);
    await viewerPage.goto(`/rounds/${roundId}`);
    await waitForHydration(viewerPage);
    await expect(roundName(viewerPage)).toContainText("参加者が変更");
    await expect(viewerPage.getByTestId("shot-cell-1-1-1")).toHaveText("9");
    await expect(viewerPage.getByTestId("shot-cell-1-1-1")).toBeDisabled();
    await expect(viewerPage.getByTestId("score-button-9")).toHaveCount(0);
    await expect(viewerPage.getByTestId("round-menu-trigger")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await viewerContext.close();
  }
});
