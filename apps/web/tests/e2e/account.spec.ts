import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SETTINGS_ACCOUNT_HASH } from "@/routes";
import { expect, test } from "./fixtures";
import {
  createConfirmedUser,
  emailOfUser,
  prepareConfirmedUserSession,
  SHARED_AUTH_STATE_PATH,
  signInWithEmailOtp,
  signOutFromSettings,
  signUpAndSignIn,
  waitForHydration,
} from "./helpers/auth";
import {
  getUserStatus,
  refreshStatus,
  updatePasswordDirect,
} from "./helpers/auth-api";
import {
  createGoogleLinkedUser,
  isCurrentRefreshToken,
  resetOtpSendInterval,
} from "./helpers/auth-db";
import { blockGoogle, returnCancelledFromGoogle } from "./helpers/google-auth";
import {
  getEmailFromMailpit,
  getOtpCodeFromMailpit,
  mailIds,
} from "./helpers/mailpit";
import { createRoundWithClient } from "./helpers/rounds";
import { comeBackOnline, goOffline } from "./helpers/service-worker";
import { overlapNextRefresh } from "./helpers/session-overlap";
import { revokeAllSessions } from "./helpers/session-revoke";
import { homeHeading, settingsPanel } from "./helpers/settings";
import {
  AUTH_COOKIE,
  authMethodOf,
  expireStoredSession,
  readChunkedTokens,
  readStoredTokens,
} from "./helpers/stored-session";
import { waitForTurnstileToken } from "./helpers/turnstile";

const authText = translatorFor("auth");
const introductionText = translatorFor("introduction");
const navigationText = translatorFor("navigation");
const sharedText = translatorFor("shared");

// サインイン、サインアウト、サインインの喪失を検証するため、共有の認証状態を使わず、使い捨てのユーザーで専用のセッションを使う。
test.use({ storageState: { cookies: [], origins: [] } });

// supabase/config.tomlのjwt_expiry（3600秒）を越える時間。
const PAST_JWT_EXPIRY_MS = 3_600_000 + 60_000;
const TOKEN_API = "**/auth/v1/token*";

function anonymousClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

const destination = "/rounds#settings/account/email";

// 使い捨てユーザーでサインインし、メイン画面を開く。
// 時計は画面遷移より前に差し替える必要があるため、サインインの前に呼ぶ。
async function signInAsDisposableUser(page: Page, prefix: string) {
  await signUpAndSignIn(page, {
    email: `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}@aims.test`,
    password: "password1",
  });
  await waitForHydration(page);
}

async function signInAndOpenDialog(
  page: Page,
  prefix: string,
  options: {
    installClock?: boolean;
    path?: string;
  } = {},
) {
  // 時計は画面遷移より前に差し替える必要がある。
  if (options.installClock) await page.clock.install();
  await signUpAndSignIn(page, {
    email: `${prefix}-${Date.now()}@aims.test`,
    password: "password1",
  });
  await waitForHydration(page);
  // path は設定パネルを開く前の画面。左パネルの設定の項目で設定パネルを開く。
  if (options.path) {
    await page.goto(options.path);
    await waitForHydration(page);
  }
  return openSignOutDialog(page);
}

async function openSignOutDialog(page: Page) {
  await page
    .getByRole("link", {
      name: navigationText("leftPanelSettings"),
      exact: true,
    })
    .click();
  await expect(settingsPanel(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));
  await page.getByRole("button", { name: authText("signOut") }).click();
  const confirmButton = page.getByRole("button", {
    name: authText("signOutConfirmLabel"),
  });
  await expect(confirmButton).toBeVisible();
  return { confirmButton };
}

test.describe("パスワードを使わない", () => {
  test("直接のパスワードgrantは正しいパスワードでもトークンを発行しない", async () => {
    const email = `password-denied-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email, storedPassword: "stored-password1" });
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email,
        password: "stored-password1",
        options: { captchaToken: "test-captcha-token" },
      });
      expect(error !== null).toBe(true);
      expect(data.session === null).toBe(true);
      const { error: denied } = await client.from("rounds").select("id");
      expect(denied !== null).toBe(true);
    } finally {
      await client.auth.stopAutoRefresh();
    }
  });

  test("OTP後に直接パスワードを更新しても新しいパスワード認証は復活しない", async () => {
    const email = `updated-password-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email, storedPassword: "stored-password1" });
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    try {
      const { data, error } = await signInWithEmailOtp(client, email);
      expect(error === null && data.session !== null).toBe(true);
      const updated = await updatePasswordDirect(
        data.session?.access_token ?? "",
        { password: "updated-password1" },
      );
      expect(updated.status).toBe(200);
      expect(
        (await getUserStatus(data.session?.access_token ?? "")).status,
      ).toBe(200);
      expect(
        (await refreshStatus(data.session?.refresh_token ?? "")).status,
      ).toBe(200);
      await client.auth.signOut({ scope: "local" });
      const attempt = await client.auth.signInWithPassword({
        email,
        password: "updated-password1",
        options: { captchaToken: "test-captcha-token" },
      });
      expect(attempt.error !== null && attempt.data.session === null).toBe(
        true,
      );
    } finally {
      await client.auth.stopAutoRefresh();
    }
  });

  test("直接password signupを要求してもパスワードのセッションを発行できない", async () => {
    const email = `direct-signup-${randomUUID()}@aims.test`;
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    try {
      const registered = await client.auth.signUp({
        email,
        password: "signup-password1",
        options: { captchaToken: "test-captcha-token" },
      });
      expect(registered.data.session === null).toBe(true);
      const attempt = await client.auth.signInWithPassword({
        email,
        password: "signup-password1",
        options: { captchaToken: "test-captcha-token" },
      });
      expect(attempt.data.session === null && attempt.error !== null).toBe(
        true,
      );
      expect((await client.from("rounds").select("id")).error !== null).toBe(
        true,
      );
    } finally {
      await client.auth.stopAutoRefresh();
    }
  });

  test("直接回復要求のメールはコードだけで、回復コードの確認後に直接パスワードを更新してもそのパスワードでは認証できない", async () => {
    const email = `recovery-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email, storedPassword: "stored-password1" });
    const previous = await mailIds(email);
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      options,
    );
    const probe = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      options,
    );
    try {
      const sent = await client.auth.resetPasswordForEmail(email, {
        captchaToken: "test-captcha-token",
      });
      expect(sent.error === null).toBe(true);
      const message = await getEmailFromMailpit(email, undefined, previous);
      expect(message.html).not.toMatch(/href\s*=|ConfirmationURL|パスワード/i);

      // 回復コードの確認は実Authが方式otpとして発行し、通常のメールOTPと同等に扱う。
      const token = await getOtpCodeFromMailpit(email, previous);
      const verified = await client.auth.verifyOtp({
        email,
        token,
        type: "recovery",
      });
      const issued = verified.data.session;
      expect(issued ? authMethodOf(issued.access_token) : null).toBe("otp");

      // 更新API自体の成否は問わず、更新したパスワードでの認証が成立しないことを確かめる。
      await client.auth.updateUser({ password: "recovered-password1" });
      const passwordAttempt = await probe.auth.signInWithPassword({
        email,
        password: "recovered-password1",
        options: { captchaToken: "test-captcha-token" },
      });
      expect(
        passwordAttempt.data.session === null && passwordAttempt.error !== null,
      ).toBe(true);
      expect((await probe.from("rounds").select("id")).error !== null).toBe(
        true,
      );
    } finally {
      await Promise.all([
        client.auth.stopAutoRefresh(),
        probe.auth.stopAutoRefresh(),
      ]);
    }
  });

  for (const signedIn of [false, true]) {
    test.describe(`未定義URL（認証済み:${signedIn}）`, () => {
      test.use({
        storageState: signedIn
          ? SHARED_AUTH_STATE_PATH
          : { cookies: [], origins: [] },
      });
      test("廃止済みの再設定URLとサインアップのURLも任意の未定義URLも見つからない画面を返す", async ({
        page,
      }) => {
        for (const path of [
          "/reset-password",
          "/signup",
          "/signup?returnTo=%2Frounds",
          "/unknown-auth-page",
        ]) {
          const response = await page.goto(path);
          expect(response?.status()).toBe(404);
          const { pathname, search } = new URL(page.url());
          expect(pathname + search).toBe(path);
          await expect(
            page.getByRole("heading", { name: "404", exact: true }),
          ).toBeVisible();
        }
      });
    });
  }
});

test.describe("サインインする", () => {
  test("確認済み利用者がOTPでログインすると、設定項目付きの遷移元の画面へ進む", async ({
    page,
  }) => {
    // メールを送付してコード入力へ進む。
    const email = `signin-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email, storedPassword: "stored-password1" });
    const previous = await mailIds(email);
    await page.goto(`/signin?returnTo=${encodeURIComponent(destination)}`);
    await waitForHydration(page);
    await page.getByPlaceholder(authText("emailPlaceholder")).fill(email);
    await waitForTurnstileToken(page, 1);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toBeVisible();

    // 届いたコードを確認して目的の画面へ進む。
    const code = await getOtpCodeFromMailpit(email, previous);
    await page.getByPlaceholder(authText("otpCodePlaceholder")).fill(code);
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`${destination.replaceAll("/", "\\/")}$`),
    );
    const tokens = await readStoredTokens(page.context());
    expect(authMethodOf(tokens.accessToken)).toBe("otp");
  });

  test("未登録メールへ届いたコードを確認すると、パスワードなしで登録されて一覧へ進み、ローカルDBに利用者が作られる", async ({
    page,
  }) => {
    // 新規メールを送付してコード入力へ進む。
    const email = `signup-${randomUUID()}@aims.test`;
    const previous = await mailIds(email);
    await page.goto("/signin");
    await waitForHydration(page);
    await page.getByPlaceholder(authText("emailPlaceholder")).fill(email);
    await waitForTurnstileToken(page, 1);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toBeVisible();

    // 認証リンクのないメールのコードを確認して登録を完了する。
    const message = await getEmailFromMailpit(email, undefined, previous);
    expect(message.html).toContain("15");
    expect(message.html).not.toMatch(/href\s*=|ConfirmationURL|パスワード/i);
    const code = await getOtpCodeFromMailpit(email, previous);
    await page.getByPlaceholder(authText("otpCodePlaceholder")).fill(code);
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/rounds$/);
    const tokens = await readStoredTokens(page.context());
    expect(await emailOfUser(tokens.userId)).toBe(email);
  });

  test("未登録メールで保護画面の設定項目から認証すると、確認後に同じ画面と設定項目へ戻る", async ({
    page,
  }) => {
    // 設定項目を指す遷移元付きのサインインで、新規メールを送付する。
    const email = `signup-return-${randomUUID()}@aims.test`;
    const previous = await mailIds(email);
    await page.goto(
      `/signin?returnTo=${encodeURIComponent("/rounds/new#settings/account/email")}`,
    );
    await waitForHydration(page);
    await page.getByPlaceholder(authText("emailPlaceholder")).fill(email);
    await waitForTurnstileToken(page, 1);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toBeVisible();

    // 届いたコードを確認して、遷移元へ進む。
    await page
      .getByPlaceholder(authText("otpCodePlaceholder"))
      .fill(await getOtpCodeFromMailpit(email, previous));
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/rounds\/new#settings\/account\/email$/);
  });

  test("登録済みメールで確認しても、同じ利用者IDと元の記録と他のセッションを維持する", async ({
    page,
  }) => {
    // 実OTPで元の利用者と記録を準備する。
    const email = `existing-signin-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email });
    const client = anonymousClient();
    try {
      const first = await signInWithEmailOtp(client, email);
      const originalId = first.data.user?.id;
      expect(first.error).toBeNull();
      expect(originalId).toBeDefined();
      const name = `登録前の記録-${randomUUID()}`;
      await createRoundWithClient(client, {
        name,
        roundDate: "2026-08-24",
        distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
      });

      // 同じメールを送付してコード入力へ進む。
      await resetOtpSendInterval(email);
      const previous = await mailIds(email);
      await page.goto("/signin");
      await waitForHydration(page);
      await page.getByPlaceholder(authText("emailPlaceholder")).fill(email);
      await waitForTurnstileToken(page, 1);
      await page
        .getByRole("button", { name: authText("emailContinue") })
        .click();
      await expect(
        page.getByPlaceholder(authText("otpCodePlaceholder")),
      ).toBeVisible();

      // 確認しても元のIDのまま記録へ戻り、別セッションも維持する。
      await page
        .getByPlaceholder(authText("otpCodePlaceholder"))
        .fill(await getOtpCodeFromMailpit(email, previous));
      await page
        .getByRole("button", { name: authText("otpVerify"), exact: true })
        .click();
      await expect(page).toHaveURL(/\/rounds$/);
      const restored = await readStoredTokens(page.context());
      expect(restored.userId).toBe(originalId);
      await expect(page.getByText(name)).toBeVisible();
      expect((await client.auth.getUser()).data.user?.id).toBe(originalId);
    } finally {
      await client.auth.stopAutoRefresh();
    }
  });

  test("「Googleで続ける」は、チェックの完了を待たずに押せてGoogleの画面へ移り、取り消して戻ると、何も知らせずにサインイン画面へ戻り、再度押せる", async ({
    page,
  }) => {
    // チェックの完了を待たずに「Googleで続ける」を押して、Googleの画面へ移る。
    const google = await blockGoogle(page);
    await page.goto(`/signin?returnTo=${encodeURIComponent(destination)}`);
    await waitForHydration(page);
    const googleButton = page.getByRole("button", {
      name: authText("googleContinue"),
    });
    await googleButton.click();
    const authorization = await google.authorization();
    expect(google.requests).toHaveLength(1);

    // Googleの画面で取り消して、サインイン画面へ戻る。
    await returnCancelledFromGoogle(page, authorization);
    await expect(page).toHaveURL(/\/signin/);
    await expect(googleButton).toBeEnabled();
    await expect(
      page.getByText(authText("failure.google_auth_failed")),
    ).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has("error")).toBe(false);
    expect(
      (await page.context().cookies()).some(({ name }) => name === AUTH_COOKIE),
    ).toBe(false);
    await expect(googleButton).toBeEnabled();
  });

  test("オフラインで「Googleで続ける」を押すと、オフラインの文言が示され、Googleへ移らない", async ({
    page,
  }) => {
    const google = await blockGoogle(page);
    await page.goto("/signin");
    await waitForHydration(page);

    await page.context().setOffline(true);
    await page
      .getByRole("button", { name: authText("googleContinue") })
      .click();

    await expect(page.getByText(authText("failure.offline"))).toBeVisible();
    await expect(page).toHaveURL(/\/signin$/);
    expect(google.requests).toEqual([]);
  });

  test("Googleにだけ残るアドレスでコードを要求すると、コード入力へ進まず案内が出て、通常の登録済みのアドレスはコード入力へ進む", async ({
    page,
  }) => {
    // 実物のチェックは、送信のたびのやり直しで新しい結果を渡す。モックにも同じ取り直しをさせる。
    await page.addInitScript(() => {
      Object.assign(window, { e2eTurnstileReissueOnReset: true });
    });
    const googleOnlyAddress = `google-only-${randomUUID()}@aims.test`;
    await createGoogleLinkedUser({
      email: `google-account-${randomUUID()}@aims.test`,
      emailIdentity: false,
      googleEmail: googleOnlyAddress,
    });
    const registeredAddress = `registered-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email: registeredAddress });

    // Googleにだけ残るアドレスで要求して、案内が出るまで進む。
    await page.goto("/signin");
    await waitForHydration(page);
    await page
      .getByPlaceholder(authText("emailPlaceholder"))
      .fill(googleOnlyAddress);
    await waitForTurnstileToken(page, 1);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await expect(
      page.getByText(authText("failure.google_only_address")),
    ).toBeVisible();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toHaveCount(0);

    // 登録済みのアドレスで要求し直して、コード入力へ進む。
    await page
      .getByPlaceholder(authText("emailPlaceholder"))
      .fill(registeredAddress);
    await waitForTurnstileToken(page, 2);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toBeVisible();
  });

  test("サインイン画面でAIMSロゴを押すと、紹介画面へ移動する", async ({
    page,
  }) => {
    await page.goto("/signin");
    await waitForHydration(page);

    await page.getByRole("link", { name: sharedText("logoAlt") }).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole("heading", { name: introductionText("catch") }),
    ).toBeVisible();
  });

  test("未登録メールもコード入力へ進むが誤コードで保護画面へ入れず、同じ画面に留まる", async ({
    page,
  }) => {
    // 未登録メールを送付し共通のコード入力へ進む。
    await page.goto("/signin");
    await waitForHydration(page);
    await page
      .getByPlaceholder(authText("emailPlaceholder"))
      .fill(`unknown-${randomUUID()}@aims.test`);
    await waitForTurnstileToken(page, 1);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toBeVisible();

    // 誤コードを確認すると理由を表示し同じ画面に留まる。
    await page.getByPlaceholder(authText("otpCodePlaceholder")).fill("000000");
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toHaveAccessibleDescription(authText("fieldError.code.expiredOrInvalid"));
    await expect(page).toHaveURL(/\/signin$/);
  });

  test("チェックの完了前に「メールで続ける」を押しても、チェックが終わるとそのままコード入力へ進み、再送は待ちの間は押せない", async ({
    page,
  }) => {
    // 1つ目のウィジェットのトークンを止めて、チェックが終わる前に押す。
    await page.addInitScript(() => {
      Object.assign(window, { e2eTurnstileFailFromCall: 1 });
    });
    await page.goto("/signin");
    await waitForHydration(page);
    await page
      .getByPlaceholder(authText("emailPlaceholder"))
      .fill(`check-wait-${randomUUID()}@aims.test`);
    const submit = page.getByRole("button", {
      name: authText("emailContinue"),
    });
    await submit.click();
    await expect(submit).toBeDisabled();

    // チェックが終わると、押し直さずにコード入力へ進む。
    await page.evaluate(() =>
      (
        window as unknown as { e2eTurnstileRelease(): void }
      ).e2eTurnstileRelease(),
    );
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toBeVisible();

    // 再送は、待ちの間は押せず、スピナーを出さない。
    const resend = page.getByRole("button", {
      name: new RegExp(`^${authText("otpResend")}`),
    });
    await expect(resend).toBeDisabled();
    await expect(resend.locator("svg")).toHaveCount(0);
  });
});

test.describe("サインインしていないとき、サインインが切れたとき", () => {
  test("未認証でラウンドの開始画面を開くと、開いた画面を遷移元に付けてサインイン画面へ移動する", async ({
    page,
  }) => {
    // 代表として/rounds/newを開く。/rounds・/rounds/[id]・クエリ付きは単体テスト（session.test.ts）で検証する。
    await page.goto("/rounds/new");

    await expect(page).toHaveURL(/\/signin\?returnTo=%2Frounds%2Fnew$/);
  });

  test("更新の対象のセッションでサインインを要求すると、最初の転送だけでブラウザが認証サービスの現在のトークンを保存し、ホームを利用できる", async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("Missing application URL in e2e test.");
    // 実SDKが作ったセッションの期限の記録だけを過去にして、画面を開く前に、更新の対象の状態を作る。
    await prepareConfirmedUserSession(context, baseURL, {
      email: `nav-redirect-refresh-${randomUUID()}@aims.test`,
      password: "unused",
    });
    await expireStoredSession(context);
    const before = await readChunkedTokens(context);

    // 画面を開かずにサインインを要求し、最初の転送だけで現在のトークンが保存された状態へ進む。
    // 転送先の応答でもセッションは回復しうるため、転送を追わず、ほかの要求を送る前に照合する。
    const response = await context.request.get("/signin", { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    const destination = new URL(response.headers().location, baseURL);
    expect(destination.href).toBe(new URL("/rounds", baseURL).href);
    // 失敗の表示にトークンを出さないため、真偽にしてから確かめる。
    const writesSession = response
      .headersArray()
      .some(
        ({ name, value }) =>
          name.toLowerCase() === "set-cookie" && value.startsWith(AUTH_COOKIE),
      );
    expect(writesSession, "最初の転送がセッションのCookieを書く").toBe(true);
    const stored = await readChunkedTokens(context);
    expect(stored.refreshToken !== before.refreshToken).toBe(true);
    expect(await isCurrentRefreshToken(stored)).toBe(true);

    // 転送先を開いて、ホームを使う。
    await page.goto(destination.href);
    await waitForHydration(page);
    await expect(page).toHaveURL(/\/rounds$/);
    await expect(homeHeading(page)).toBeVisible();
  });

  test("ラウンド一覧を2つのタブで開いているとき、一方のタブでサインアウトした後、もう一方のタブで画面を遷移すると、サインイン画面へ移動する", async ({
    page,
  }) => {
    await signInAsDisposableUser(page, "nav-two-tabs");
    const otherTab = await page.context().newPage();
    await otherTab.goto("/rounds");
    await waitForHydration(otherTab);

    await signOutFromSettings(page);

    // 認証の通知による移動に頼らず、他方のタブで保護された画面を開き直し、サインイン画面へ移動することを確かめる。
    // 認証の通知による移動と重なると、この遷移が中断されるが、移動先は同じサインイン画面である。
    await otherTab.goto("/rounds/new").catch((error: Error) => {
      if (!/interrupted by another navigation/.test(error.message)) throw error;
    });

    await expect(otherTab).toHaveURL(/\/signin/);
  });

  test("サーバー側でセッションを無効にされた後に、アクセストークンの期限を過ぎると、開いていた画面を遷移元に付けてサインイン画面へ移動する", async ({
    page,
  }) => {
    const email = `nav-revoked-return-${Date.now()}-${randomUUID().slice(0, 8)}@aims.test`;
    await page.clock.install();
    await signUpAndSignIn(page, { email, password: "password1" });
    await page.goto("/rounds/new");
    await waitForHydration(page);
    await revokeAllSessions({ email, password: "password1" });

    await page.clock.fastForward(PAST_JWT_EXPIRY_MS);

    await expect(page).toHaveURL(/\/signin\?returnTo=%2Frounds%2Fnew$/);
  });

  test("セッションの更新が通信の失敗で終わったときは、アクセストークンの期限を過ぎても、サインイン画面へ移動せず、ラウンド一覧に留まる", async ({
    page,
  }) => {
    await page.clock.install();
    await signInAsDisposableUser(page, "nav-refresh-fail");
    let refreshAttempts = 0;
    await page.route(TOKEN_API, async (route) => {
      refreshAttempts++;
      await route.abort();
    });

    await page.clock.fastForward(PAST_JWT_EXPIRY_MS);

    // 更新が実際に試みられて失敗したことを確かめてから、遷移しないことを確かめる。
    await expect.poll(() => refreshAttempts).toBeGreaterThan(0);
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(/\/rounds$/);
    await expect(homeHeading(page)).toBeVisible();
  });

  test("オフラインの間にセッションの期限が来て、オンラインに戻ったときの更新が別の書き手の更新と重なっても、サインイン画面へ移動せず、ラウンド一覧に留まる", async ({
    page,
    context,
  }) => {
    await signInAsDisposableUser(page, "nav-overlap");
    await goOffline(context);
    const { waitForOverlap } = await overlapNextRefresh(page);
    // /signinへ移っても、保存先に有効なセッションがあると/roundsへ戻されるため、画面を読み込み直していないことを印で確かめる。
    await page.evaluate(() => {
      (window as unknown as { e2eStayed: boolean }).e2eStayed = true;
    });

    await comeBackOnline(context, page);

    // 更新が実際に別の書き手の更新と重なったことを確かめてから、遷移しないことを確かめる。
    await waitForOverlap();
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(/\/rounds$/);
    expect(
      await page.evaluate(
        () => (window as unknown as { e2eStayed?: boolean }).e2eStayed,
      ),
    ).toBe(true);
    await expect(homeHeading(page)).toBeVisible();
  });
});

test.describe("サインアウトする", () => {
  test("別の画面でサインアウトを確認すると、この端末のセッションが終了し、遷移元を付けずにサインイン画面へ移動する", async ({
    page,
  }) => {
    const { confirmButton } = await signInAndOpenDialog(
      page,
      "signout-success",
      {
        path: "/rounds/new",
      },
    );

    // サインアウトを確認して、サインイン画面へ移り、ラウンド一覧へ戻されずにとどまる。
    await confirmButton.click();
    await expect(page).toHaveURL(/\/signin$/);
    await waitForHydration(page);
    await expect(
      page.getByPlaceholder(authText("emailPlaceholder")),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/signin$/);

    // 設定パネルを開いたURLを開こうとしても、サインイン画面へ移る。戻る操作はbfcacheの復元に結果が左右されるため、直接の遷移で確かめる。
    await page.goto(`/rounds${SETTINGS_ACCOUNT_HASH}`);
    await expect(page).toHaveURL(/\/signin/);

    // ラウンド一覧を開き直して、この端末のセッションが終了したことを確かめる。
    await page.goto("/rounds");
    await expect(page).toHaveURL(/\/signin/);
  });

  test("オフラインでサインアウトを確認すると、理由が表示されサインインを保ち、オンラインに戻して再度確認するとサインイン画面へ移動する", async ({
    page,
  }) => {
    const { confirmButton } = await signInAndOpenDialog(
      page,
      "signout-offline",
    );

    // オフラインでサインアウトを確認して、理由を表示したまま設定パネルに留まる。
    await page.context().setOffline(true);
    await confirmButton.click();
    await expect(page.getByText(authText("failure.offline"))).toBeVisible();
    await expect(confirmButton).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));

    // オンラインへ戻して再度確認し、サインイン画面へ移る。
    await page.context().setOffline(false);
    await confirmButton.click();
    await expect(page).toHaveURL(/\/signin$/);

    // ラウンド一覧を開き直して、この端末のセッションが終了したことを確かめる。
    await page.goto("/rounds");
    await expect(page).toHaveURL(/\/signin/);
  });

  test("認証サービスが失効を受け付けず失敗すると、理由が表示され、端末のサインインが残り、通信が戻った再度の確認でサインイン画面へ移動する", async ({
    page,
  }) => {
    const { confirmButton } = await signInAndOpenDialog(page, "signout-revoke");

    // 失効の通信が500で失敗する状態で確認して、理由を表示したまま設定パネルに留まる。
    await page.route("**/auth/v1/logout*", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ code: 500, msg: "server error" }),
      }),
    );
    await confirmButton.click();
    await expect(page.getByText(authText("failure.other"))).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));

    // 画面を開き直しても、サインインしたままであることを確かめて、再び確認の画面を開く。
    await page.goto("/rounds");
    await waitForHydration(page);
    await expect(page).toHaveURL(/\/rounds$/);
    await page.unroute("**/auth/v1/logout*");
    const retryButton = (await openSignOutDialog(page)).confirmButton;

    // 通信が戻った状態で確認して、サインイン画面へ移る。
    await retryButton.click();
    await expect(page).toHaveURL(/\/signin$/);
  });

  test("トークンを更新できずサインアウトに失敗すると、エラーが表示され、画面に留まって再度確認できる", async ({
    page,
  }) => {
    const { confirmButton } = await signInAndOpenDialog(
      page,
      "signout-failure",
      {
        installClock: true,
      },
    );

    // トークンを更新できない状態でサインアウトを確認し、エラーを表示したまま画面に留まる。
    // サインアウトが実際に失敗する経路（オフラインかつアクセストークン期限切れ）を再現する。
    // 期限切れのトークンはsignOutの前に更新が必要になり、更新が通信失敗すると、
    // signOutはセッションを消さずSIGNED_OUTも出さずにエラーを返す。
    await page.route("**/auth/v1/token*", (route) => route.abort());
    await page.clock.fastForward(PAST_JWT_EXPIRY_MS);

    await confirmButton.click();

    // auth-jsは更新の通信失敗を、待機（setTimeout）を挟んで約25秒まで再試行してから諦めるが、サインアウトの手続きは10秒（SIGN_OUT_TIMEOUT_MS）で打ち切り、通信エラーを返す。
    // 時計を差し替えているため、エラーが表示されるまで1秒ずつ進める。既定の間隔(1秒)では実時間で約13秒かかるため、間隔を短くする。
    const errorMessage = page.getByText(authText("failure.unreachable"));
    await expect
      .poll(
        async () => {
          await page.clock.runFor(1_000);
          return await errorMessage.isVisible();
        },
        { intervals: [100], timeout: 15_000 },
      )
      .toBe(true);
    await expect(confirmButton).toBeEnabled();
    // 確認ダイアログが開いている間、背後のパネルは支援技術から隠れる。
    await expect(
      page.getByRole("dialog", {
        name: translatorFor("settings")("title"),
        includeHidden: true,
      }),
    ).toBeAttached();
    await expect(page).toHaveURL(new RegExp(`${SETTINGS_ACCOUNT_HASH}$`));
  });
});

test.describe("認証コード", () => {
  test("使用済みの実OTPを別のクライアントで再使用しても保護データを読めない", async () => {
    const email = `reused-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email });
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      options,
    );
    const other = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      options,
    );
    try {
      const first = await signInWithEmailOtp(client, email);
      expect(first.data.session !== null && first.error === null).toBe(true);
      const token = await getOtpCodeFromMailpit(email);
      const reused = await other.auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      expect(reused.data.session === null && reused.error !== null).toBe(true);
      expect((await other.from("rounds").select("id")).error !== null).toBe(
        true,
      );
    } finally {
      await Promise.all([
        client.auth.stopAutoRefresh(),
        other.auth.stopAutoRefresh(),
      ]);
    }
  });

  test("送付されたコードのメールを読むだけでは認証されず、送付した端末でコードを確認した後だけ保護データを読める", async () => {
    const email = `mail-read-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email });
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const sender = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      options,
    );
    const reader = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      options,
    );
    try {
      const previous = await mailIds(email);
      const sent = await sender.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          captchaToken: "test-captcha-token",
        },
      });
      expect(sent.error === null).toBe(true);
      const token = await getOtpCodeFromMailpit(email, previous);
      const sessions = await Promise.all([
        sender.auth.getSession(),
        reader.auth.getSession(),
      ]);
      expect(sessions.map(({ data }) => data.session)).toEqual([null, null]);
      expect((await sender.from("rounds").select("id")).error !== null).toBe(
        true,
      );
      expect((await reader.from("rounds").select("id")).error !== null).toBe(
        true,
      );
      const verified = await sender.auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      expect(verified.error === null && verified.data.session !== null).toBe(
        true,
      );
      expect((await sender.from("rounds").select("id")).error === null).toBe(
        true,
      );
      expect((await reader.auth.getSession()).data.session).toBeNull();
    } finally {
      await Promise.all([
        sender.auth.stopAutoRefresh(),
        reader.auth.stopAutoRefresh(),
      ]);
    }
  });

  test("ログインのメール本文は「認証コード」の件名と6桁のコードと「15分」の期限と「心当たりがない場合」の案内を持ち、リンクを持たない", async () => {
    const email = `mail-body-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email });
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    try {
      const previous = await mailIds(email);
      const sent = await client.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          captchaToken: "test-captcha-token",
        },
      });
      expect(sent.error === null).toBe(true);
      const message = await getEmailFromMailpit(email, undefined, previous);
      expect(message.subject).toContain("認証コード");
      expect(message.html).toMatch(/>\s*\d{6}\s*</);
      expect(message.html).toContain("15分");
      expect(message.html).toContain("心当たりがない場合");
      expect(message.html).not.toMatch(/href\s*=|ConfirmationURL|パスワード/i);
    } finally {
      await client.auth.stopAutoRefresh();
    }
  });
});
