import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FRAME_PATHS, NEW_ROUND_PATH, ROUNDS_PATH } from "@/routes";
import { expect, test } from "../fixtures";
import {
  CASE_USER_STATE_PATH,
  createUserAndSignIn,
  getCaseUserEmail,
} from "../helpers/auth";
import { collectHydrationErrors } from "../helpers/hydration";
import {
  comeBackOnline,
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";
import { homeHeading } from "../helpers/settings";
import { createTeam, nameUser } from "../helpers/teams";

const authText = translatorFor("auth");
const navigationText = translatorFor("navigation");
const roundsText = translatorFor("rounds");
const teamsText = translatorFor("teams");
const invitationText = translatorFor("invitation");
const sharedText = translatorFor("shared");

// 要件に定めた/teamsの画面名。
const JOIN_SCREEN_TITLE = "チームに参加";

// 本文の表示を見る。左のパネルにも、所属するチームの一覧の失敗が出るため、範囲を絞る。
const body = (page: Page) => page.getByRole("main");

// 認証に依存しない/を使い、Service Workerが有効になるまで待つ。
async function openWithServiceWorker(page: Page) {
  await page.goto("/");
  // 初回の読み込みと登録処理が落ち着く前に別のService Workerを登録すると、
  // 新しいService Workerが待機したままになることがあるため、通信の完了を待つ。
  await page.waitForLoadState("networkidle");
  // 有効化直後のclients.claim()でページが制御されるまで待つ。/には水和の完了を表す要素がない。
  await waitForServiceWorkerControl(page, { waitForHydration: false });
}

// Serwistのプリキャッシュに入っているURLの一覧を返す。
async function precachedUrls(page: Page): Promise<string[]> {
  return await page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) =>
      name.startsWith("serwist-precache"),
    );
    const urls: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) urls.push(request.url);
    }
    return urls;
  });
}

// 今の文書に目印を置く。読み込み直すと消える。
async function markDocument(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { e2eMarker: string }).e2eMarker = "kept";
  });
}

async function markOf(page: Page) {
  return await page.evaluate(
    () => (window as unknown as { e2eMarker?: string }).e2eMarker,
  );
}

// 制御するService Workerが替わるのを、今の文書で待ち始める。
async function watchControllerChange(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { e2eReplaced: Promise<void> }).e2eReplaced =
      new Promise((resolve) =>
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => resolve(),
          { once: true },
        ),
      );
  });
}

// watchControllerChangeの後に、制御するService Workerが替わるまで待つ。
async function controllerChanged(page: Page) {
  await page.evaluate(
    () => (window as unknown as { e2eReplaced: Promise<void> }).e2eReplaced,
  );
}

test("未認証で紹介画面を開くと画面の枠が保存され、サインインした後にオフラインでホームと履歴を開くと、サインイン画面ではなくそれぞれの枠が表示され、ホームには入力中のラウンドがない旨、履歴には「ネットワークに接続されていません」が表示される", async ({
  page,
  context,
}) => {
  // 未認証で紹介画面を開き、Service Workerが静的アセットと画面の枠を保存したことを確かめる。
  const errors = collectHydrationErrors(page);
  await openWithServiceWorker(page);
  const registered = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.state;
  });
  expect(registered).toBe("activated");
  const urls = await precachedUrls(page);
  expect(urls.some((url) => url.includes("/_next/static/"))).toBe(true);
  expect(urls.some((url) => url.endsWith(".woff2"))).toBe(true);
  for (const frame of FRAME_PATHS) {
    expect(
      urls.some((url) => url.includes(`${frame}?__WB_REVISION__=`)),
      `${frame}がプリキャッシュにあること`,
    ).toBe(true);
  }

  // 保存されたホームの枠の本文。
  const frameBodies = await page.evaluate(async (frames) => {
    const name = (await caches.keys()).find((n) =>
      n.startsWith("serwist-precache"),
    ) as string;
    const cache = await caches.open(name);
    const bodies: Record<string, string> = {};
    for (const request of await cache.keys()) {
      const frame = frames.find((f) =>
        request.url.includes(`${f}?__WB_REVISION__=`),
      );
      if (frame)
        bodies[frame] = (await (await cache.match(request))?.text()) ?? "";
    }
    return bodies;
  }, FRAME_PATHS);
  expect(frameBodies[ROUNDS_PATH], "ホームの枠の本文").toContain(
    roundsText("newRoundLabel"),
  );

  // 入力中のラウンドが端末に無い使い捨てのユーザーでサインインし、ホームへ進む。
  await createUserAndSignIn(page, {
    email: `e2e-offline-list-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
  });

  // オフラインでホームを開き、Service Workerが返したホームの枠と入力中のラウンドがない旨が表示され、サインイン画面と取得の失敗の表示が出ないことを確かめる。
  await goOffline(context);
  const response = await page.goto("/rounds");
  expect(response?.fromServiceWorker()).toBe(true);
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(homeHeading(page)).toBeVisible();
  await expect(page.getByText(roundsText("homeEmpty"))).toBeVisible();
  await expect(body(page).getByText(sharedText("offline"))).toHaveCount(0);
  await expect(page.getByPlaceholder(authText("emailPlaceholder"))).toHaveCount(
    0,
  );
  expect(errors, "ハイドレーションエラーがないこと").toEqual([]);

  // オフラインで履歴を開き、Service Workerが返した履歴の枠と「ネットワークに接続されていません」が表示され、サインイン画面とラウンドの無い表示が出ないことを確かめる。
  const historyResponse = await page.goto("/rounds/history");
  expect(historyResponse?.fromServiceWorker()).toBe(true);
  await expect(page).toHaveURL(/\/rounds\/history\?return=1$/);
  await expect(body(page).getByText(sharedText("offline"))).toBeVisible();
  await expect(page.getByText(roundsText("historyEmpty"))).toHaveCount(0);
  await expect(page.getByPlaceholder(authText("emailPlaceholder"))).toHaveCount(
    0,
  );
  expect(errors, "ハイドレーションエラーがないこと").toEqual([]);
});

test("未認証で、オフラインでサインイン後の画面を開くと、端末に保存したサインイン画面へ、開いた画面を遷移元に付けて移る", async ({
  page,
  context,
}) => {
  await openWithServiceWorker(page);
  await goOffline(context);

  await page.goto("/rounds/new");

  await expect(page).toHaveURL(/\/signin\?returnTo=%2Frounds%2Fnew$/);
  await expect(
    page.getByPlaceholder(authText("emailPlaceholder")),
  ).toBeVisible();
});

test.describe("認証済みで開く", () => {
  test.use({ storageState: CASE_USER_STATE_PATH });

  test("オフラインでサインイン画面を開くと、端末に保存したサインイン画面から遷移元の画面へ移る", async ({
    page,
    context,
  }) => {
    await openWithServiceWorker(page);
    await goOffline(context);

    const response = await page.goto(
      `/signin?returnTo=${encodeURIComponent(NEW_ROUND_PATH)}`,
    );

    expect(response?.fromServiceWorker()).toBe(true);
    await expect(page).toHaveURL(/\/rounds\/new$/);
    await expect(page.getByTestId("round-start-button")).toBeVisible();
  });

  test("プリセットを端末に保存していないとき、オフラインでラウンドの作成を開くと、枠と「ネットワークに接続されていません」が表示され、オンラインに戻るとプリセット一覧が表示される", async ({
    page,
    context,
  }) => {
    // オフラインでラウンドの作成を開き、Service Workerが返した枠と「ネットワークに接続されていません」を確かめる。
    const errors = collectHydrationErrors(page);
    await openWithServiceWorker(page);
    await goOffline(context);
    const response = await page.goto("/rounds/new");
    expect(response?.fromServiceWorker()).toBe(true);
    await expect(page.getByTestId("round-start-button")).toBeVisible();
    await expect(body(page).getByText(sharedText("offline"))).toBeVisible();
    expect(errors, "ハイドレーションエラーがないこと").toEqual([]);

    // オンラインに戻り、プリセット一覧が表示されることを確かめる。
    await comeBackOnline(context, page);
    await expect(page.getByTestId("round-preset-button").first()).toBeVisible();
    await expect(body(page).getByText(sharedText("offline"))).toHaveCount(0);
  });

  test("オフラインで/teamsを開くと、レフトパネルに「ネットワークに接続されていません」と再試行が出て、/teamsの欄を使え、サインイン画面にならず、ラウンドの開始画面へ移って戻れ、オンラインに戻ると再試行を押さずにチームが出る", async ({
    page,
    context,
  }) => {
    const user = { email: getCaseUserEmail() };
    await nameUser(user, "佐藤");
    await createTeam(user, "朝練");
    const panel = page.getByRole("complementary");
    const panelFailure = panel.getByText(sharedText("offline"));
    const panelTeam = panel.getByRole("link", { name: "朝練", exact: true });
    const joinHeading = page.getByRole("heading", {
      level: 1,
      name: JOIN_SCREEN_TITLE,
    });

    // オフラインで/teamsを開き、Service Workerが返した枠と、左パネルの失敗の表示を確かめる。
    const errors = collectHydrationErrors(page);
    await openWithServiceWorker(page);
    await goOffline(context);
    const response = await page.goto("/teams");
    expect(response?.fromServiceWorker()).toBe(true);
    await expect(page).toHaveURL(/\/teams$/);
    await expect(joinHeading).toBeVisible();
    await expect(panelFailure).toBeVisible();
    await expect(
      panel.getByRole("button", { name: sharedText("fetchRetry") }),
    ).toBeVisible();
    await expect(page.getByLabel(invitationText("codeLabel"))).toBeEditable();
    await expect(page.getByLabel(teamsText("teamName"))).toBeEditable();
    await expect(
      page.getByPlaceholder(authText("emailPlaceholder")),
    ).toHaveCount(0);
    expect(errors, "ハイドレーションエラーがないこと").toEqual([]);

    // レフトパネルから、文書を読み込み直さずにラウンドの開始画面へ移り、/teamsへ戻る。
    // 文書に目印を置き、移った後も残ることで、読み込み直していないことを確かめる(Next.jsが自分以外の積んだ履歴の扱いを変えたときに検知するため)。
    await markDocument(page);
    await panel
      .getByRole("link", { name: navigationText("leftPanelStartRound") })
      .click();
    await expect(page).toHaveURL(/\/rounds\/new$/);
    await expect(page.getByTestId("round-start-button")).toBeVisible();
    await panel
      .getByRole("link", {
        name: navigationText("leftPanelTeams"),
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/\/teams$/);
    await expect(panelFailure).toBeVisible();
    expect(await markOf(page)).toBe("kept");

    // オンラインに戻り、再試行を押さずに左パネルにチームが出ることを確かめる。
    await comeBackOnline(context, page);
    await expect(panelTeam).toBeVisible();
    await expect(panelFailure).toHaveCount(0);
  });

  test("開いている2つのタブは、新しい版が届いた後、どちらのタブでもリンクを押すと文書を読み込み直して移り先を表示する", async ({
    page,
    context,
  }) => {
    // 2つのタブでホームを開き、Service Workerが制御するまで待つ。
    // 文書に目印を置き、目印が消えることで文書を読み込み直したことを確かめる(読み込み直さない移動は、上のテストが確かめる)。
    await openWithServiceWorker(page);
    const other = await context.newPage();
    for (const tab of [page, other]) {
      await tab.goto("/rounds");
      await expect(homeHeading(tab)).toBeVisible();
      await markDocument(tab);
    }

    // 1つ目のタブから別のURLのService Workerを登録して、新しい版が届いた状態にし、両方のタブが新しい版の制御に移るのを待つ。
    // 配信元のsw.jsはビルドごとに1つのため、スクリプトのURLを変えて更新を起こす(Playwrightの通信の差し替えはService Workerのスクリプトの取得に効かない)。
    for (const tab of [page, other]) await watchControllerChange(tab);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js?e2e=next");
    });
    for (const tab of [page, other]) await controllerChanged(tab);

    // 両方のタブでリンクを押し、どちらも文書を読み込み直して移り先が表示されることを確かめる。
    // 読み込み直したタブは、アプリの登録で元のURLのService Workerを登録し直し、もう1度制御が替わる(テストだけが別のURLを登録したために起きる)。
    // その切り替えの途中に始めた移動は終わらないことがあるため、両方のタブで先にリンクを押してから確かめる。
    await Promise.all(
      [page, other].map((tab) =>
        tab
          .getByRole("link", {
            name: navigationText("leftPanelTeams"),
            exact: true,
          })
          .click(),
      ),
    );
    for (const tab of [page, other]) {
      await expect(tab).toHaveURL(/\/teams$/);
      await expect(
        tab.getByRole("heading", { level: 1, name: JOIN_SCREEN_TITLE }),
      ).toBeVisible();
      expect(await markOf(tab)).toBeUndefined();
    }
  });
});
