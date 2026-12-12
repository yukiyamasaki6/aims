import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { roundPath } from "@/routes";
import { expect, test } from "../fixtures";
import { createConfirmedUser, waitForHydration } from "../helpers/auth";
import { resetOtpSendInterval } from "../helpers/auth-db";
import type { DbSession } from "../helpers/local-db";
import {
  addOwner,
  beginAs,
  expectWaitingForLock,
  withDbSessions,
  withLocalDb,
} from "../helpers/local-db";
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
  await expect(page).toHaveURL(roundPath(newId));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("shot-cell-1-1-1")).toHaveText("10");
  await expect(page.getByTestId("shot-cell-1-1-2")).toHaveText("9");

  // テンキーで次の点数を記録できる。
  const recorded = page.waitForResponse("**/rest/v1/rpc/record_shots");
  await page.getByTestId("score-button-9").click();
  expect((await recorded).ok()).toBe(true);
  await expect(page.getByTestId("shot-cell-1-1-3")).toHaveText("9");
});

// 端末の共有の機能を、渡された文とURLを記録する偽物に替える。
async function recordShares(page: Page) {
  await page.addInitScript(() => {
    const shared: { text: string; url: string }[] = [];
    Object.assign(window, { e2eShared: shared });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: { text: string; url: string }) => {
        shared.push({ text: data.text, url: data.url });
      },
    });
  });
}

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

test("招待のリンクを開いた未サインインの人が、サインインと名前の設定の後にラウンドを確かめて参加し、無効化後も記録と名前を変更できる", async ({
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
    await recordShares(ownerPage);
    await ownerPage.goto(`/rounds/${roundId}`);
    await waitForHydration(ownerPage);
    const ownerButton = (name: string) =>
      ownerPage.getByRole("button", { name, exact: true });
    const code = ownerPage.getByTestId("invite-code");

    // 所有者が招待を開くと、発行や有効期間より先にユーザー名の設定が出る。
    await ownerButton(roundsText("invite")).click();
    await expect(
      ownerPage.getByRole("dialog", { name: profileText("setupTitle") }),
    ).toBeVisible();
    await expect(ownerButton(invitationText("issue"))).toHaveCount(0);
    await ownerPage
      .getByRole("textbox", { name: profileText("userName") })
      .fill("佐藤");
    await ownerButton(profileText("setupSubmit")).click();
    await expect(
      ownerPage.getByRole("dialog", { name: profileText("setupTitle") }),
    ).toHaveCount(0);

    // 名前を決めると招待のダイアログへ進み、既定の期間で発行すると、コードとQRコードが出る。
    await ownerButton(invitationText("issue")).click();
    await expect(code).toBeVisible();
    await expect(
      ownerPage.getByRole("img", { name: invitationText("qrLabel") }),
    ).toBeVisible();
    const inviteCode = (await code.innerText()).replaceAll("-", "");

    // 期限が、日本時間のM/D H:mm(年は今年でないときだけ)で示され、DBの期限は既定の24時間後になる。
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
    const otherYear =
      tokyo(expiresAt, { year: "numeric" }) !==
      tokyo(new Date(), { year: "numeric" });
    await expect(
      ownerPage.getByText(
        invitationText("validUntil", {
          date: tokyo(expiresAt, {
            ...(otherYear ? { year: "numeric" } : {}),
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            hourCycle: "h23",
          }),
        }),
      ),
    ).toBeVisible();

    // 招待リンクを共有すると、共有文と参加の画面のURLが渡る。
    await ownerButton(invitationText("shareLink")).click();
    const invitePath = `/rounds/join?invite=${inviteCode}`;
    const link = new URL(invitePath, ownerPage.url()).href;
    await expect
      .poll(() =>
        ownerPage.evaluate(
          () =>
            (
              window as unknown as {
                e2eShared: { text: string; url: string }[];
              }
            ).e2eShared,
        ),
      )
      .toEqual([{ text: roundsText("inviteShareText"), url: link }]);
    await ownerPage.keyboard.press("Escape");

    // 招待された人がリンクを開き、メールのコードでサインインして、同じ参加の画面へ戻る。
    await page.goto(link);
    await expect(page).toHaveURL(/\/signin\?returnTo=/);
    await signInWithMailCode(page, joiner.email);
    await expect(page).toHaveURL(invitePath);

    // 最初にユーザー名の設定が出て、招待先と「参加」はまだ出ない。
    const joinButton = page.getByRole("button", {
      name: invitationText("join"),
      exact: true,
    });
    await expect(
      page.getByRole("textbox", { name: profileText("userName") }),
    ).toBeVisible();
    await expect(page.getByText("コードの共有")).toHaveCount(0);
    await expect(joinButton).toHaveCount(0);

    // 名前を決めると、ラウンド名・日付・所有者名が出る。
    await page
      .getByRole("textbox", { name: profileText("userName") })
      .fill("鈴木");
    await page
      .getByRole("button", { name: profileText("setupSubmit"), exact: true })
      .click();
    await expect(page.getByText("コードの共有")).toBeVisible();
    await expect(page.getByText("2026-12-11")).toBeVisible();
    await expect(page.getByText("佐藤", { exact: true })).toBeVisible();

    // 参加すると詳細で「射手を登録」が開き、閉じて再読み込みしても開かない。
    await joinButton.click();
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
    await ownerButton(roundsText("invite")).click();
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
    await expect(
      viewerPage.getByRole("heading", {
        level: 1,
        name: "参加者が変更",
        exact: true,
      }),
    ).toBeVisible();
    await expect(viewerPage.getByTestId("shot-cell-1-1-1")).toHaveText("9");
    await expect(viewerPage.getByTestId("shot-cell-1-1-1")).toBeDisabled();
    await expect(viewerPage.getByTestId("score-button-9")).toHaveCount(0);
    await expect(viewerPage.getByTestId("round-invite-trigger")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await viewerContext.close();
  }
});

// 競合は公開RPCを独立接続で呼び、先行操作がロックを保持した状態で後続の待ちを観測する。
// アカウント削除だけは既存の削除競合試験と同じpurge_accountを使い、外部の法定記録サービスを除くDB処理を検証する。
type RaceRound = {
  roundId: string;
  owner: string;
  coOwner: string;
  joiner: string;
  code: string;
};
async function withRaceRound(
  run: (round: RaceRound) => Promise<void>,
  invite: "valid" | "expired" | "none" = "valid",
) {
  const round: RaceRound = {
    roundId: randomUUID(),
    owner: randomUUID(),
    coOwner: randomUUID(),
    joiner: randomUUID(),
    code: randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
  };
  try {
    await withLocalDb(async (db) => {
      await db.query("begin");
      await db.query("insert into auth.users (id) select unnest($1::uuid[])", [
        [round.owner, round.coOwner, round.joiner],
      ]);
      await db.query(
        "update public.users set name = '競合' where id = any($1::uuid[])",
        [[round.owner, round.coOwner, round.joiner]],
      );
      await db.query(
        "insert into public.rounds (id,name,date,format,bow_type) values ($1,'競合','2026-12-11','outdoor','recurve')",
        [round.roundId],
      );
      await db.query(
        "insert into public.round_owners (round_id,user_id,shooter_number) values ($1,$2,1)",
        [round.roundId, round.owner],
      );
      await db.query(
        "insert into public.round_owners (round_id,user_id) values ($1,$2)",
        [round.roundId, round.coOwner],
      );
      if (invite !== "none")
        await db.query(
          "insert into public.round_invites (round_id,code,expires_at) values ($1,$2,now() + $3::interval)",
          [round.roundId, round.code, invite === "valid" ? "1 day" : "-1 hour"],
        );
      await db.query("commit");
    });
    await run(round);
  } finally {
    await withLocalDb(async (db) => {
      await db.query(
        "delete from public.round_owner_events where round_id=$1",
        [round.roundId],
      );
      await db.query("delete from public.round_events where round_id=$1", [
        round.roundId,
      ]);
      await db.query("delete from public.rounds where id=$1", [round.roundId]);
      for (const userId of [round.owner, round.coOwner, round.joiner])
        await db.query("select public.purge_account($1)", [userId]);
    });
  }
}
async function finalState(round: RaceRound) {
  return withLocalDb(async (db) => {
    const { rows } = await db.query<{
      codes: number;
      code: string | null;
      expiresInSeconds: number | null;
      owners: string[];
      joinedEvents: number;
    }>(
      `select
      (select count(*)::int from public.round_invites where round_id=$1) as codes,
      (select code from public.round_invites where round_id=$1) as code,
      (select extract(epoch from expires_at - now())::float8 from public.round_invites where round_id=$1) as "expiresInSeconds",
      array(select user_id::text from public.round_owners where round_id=$1 order by user_id) as owners,
      (select count(*)::int from public.round_owner_events where round_id=$1 and user_id=$2 and author_id=$2 and type='ADDED') as "joinedEvents"`,
      [round.roundId, round.joiner],
    );
    return rows[0];
  });
}
function joinOn(session: DbSession, round: RaceRound) {
  return session.client.query<{ result: string }>(
    "select public.join_round($1) as result",
    [round.code],
  );
}
// 失敗するRPCではトランザクションが中断するので、エラーを値にしてからROLLBACKする。
async function rejectionOf(run: Promise<unknown>) {
  try {
    await run;
    return null;
  } catch (error) {
    return error as { code: string; message: string };
  }
}
async function commitBeforeWaitingResult(first: DbSession, second: DbSession) {
  await expectWaitingForLock(second);
  await first.client.query("commit");
}

test("期限切れの行がある状態の別所有者の同時発行は、一方だけが成功してコードと期限を返し、他方は23505の失敗になり、期限は成功した側の値になる", async () => {
  await withRaceRound(async (round) => {
    await withDbSessions(2, async ([first, second]) => {
      await beginAs(first, round.owner);
      await beginAs(second, round.coOwner);
      const issued = await first.client.query<{
        code: string;
        expires_at: Date;
      }>(
        "select code, expires_at from public.issue_round_invite_code($1, 3600)",
        [round.roundId],
      );
      const waiting = rejectionOf(
        second.client.query(
          "select code, expires_at from public.issue_round_invite_code($1, 2592000)",
          [round.roundId],
        ),
      );
      await commitBeforeWaitingResult(first, second);
      expect(await waiting).toMatchObject({ code: "23505" });
      await second.client.query("rollback");
      expect(issued.rows[0].code).toMatch(
        /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$/,
      );
      const state = await finalState(round);
      expect(state.codes).toBe(1);
      expect(state.code).toBe(issued.rows[0].code);
      // 成功した側の3600秒で、他方の30日間ではない。
      expect(state.expiresInSeconds).toBeGreaterThan(3500);
      expect(state.expiresInSeconds).toBeLessThanOrEqual(3600);
    });
  }, "expired");
});

test("同じ利用者の同時参加は両方成功し、所有者とADDEDが各1件になる", async () => {
  await withRaceRound(async (round) => {
    await withDbSessions(2, async ([first, second]) => {
      await beginAs(first, round.joiner);
      await beginAs(second, round.joiner);
      expect((await joinOn(first, round)).rows[0].result).toBe(round.roundId);
      const waiting = joinOn(second, round);
      waiting.catch(() => undefined);
      await commitBeforeWaitingResult(first, second);
      expect((await waiting).rows[0].result).toBe(round.roundId);
      await second.client.query("commit");
    });
    const state = await finalState(round);
    expect(state.owners.filter((id) => id === round.joiner)).toHaveLength(1);
    expect(state.joinedEvents).toBe(1);
  });
});
