import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SETTINGS_ACCOUNT_HASH } from "@/routes";
import { expect, test } from "./fixtures";
import {
  createConfirmedUser,
  createUserAndSignIn,
  signInWithEmailOtp,
  waitForHydration,
} from "./helpers/auth";
import { createGoogleLinkedUser } from "./helpers/auth-db";
import { blockGoogle, returnCancelledFromGoogle } from "./helpers/google-auth";
import {
  getEmailFromMailpit,
  getOtpCodeFromMailpit,
  mailIds,
} from "./helpers/mailpit";
import {
  expectStillSignedIn,
  signInOnOtherDevice,
} from "./helpers/other-browser-device";
import { revokeAllSessions } from "./helpers/session-revoke";
import { homeHeading, settingsPanel } from "./helpers/settings";
import { authMethodOf, readStoredSession } from "./helpers/stored-session";
import { waitForTurnstileToken } from "./helpers/turnstile";

const authText = translatorFor("auth");
const navigationText = translatorFor("navigation");

// サインイン、サインアウト、サインインの喪失を検証するため、ケースの利用者の認証状態を使わず、ケースの中で使い捨てのユーザーを作ってサインインする。
test.use({ storageState: { cookies: [], origins: [] } });

// supabase/config.tomlのjwt_expiry（3600秒）を越える時間。
const PAST_JWT_EXPIRY_MS = 3_600_000 + 60_000;
const TOKEN_API = "**/auth/v1/token*";

const destination = "/rounds#settings/account/email";

// 使い捨てユーザーでサインインし、メイン画面を開く。
// 時計は画面遷移より前に差し替える必要があるため、サインインの前に呼ぶ。
async function signInAsDisposableUser(page: Page, prefix: string) {
  await createUserAndSignIn(page, {
    email: `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}@aims.test`,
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
  await createUserAndSignIn(page, {
    email: `${prefix}-${Date.now()}@aims.test`,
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
      const message = await getEmailFromMailpit(email, previous);
      expect(message.html).not.toMatch(/href\s*=|ConfirmationURL/i);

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
});

test.describe("サインインする", () => {
  test("確認済み利用者がOTPでログインすると、設定項目付きの遷移元の画面へ進む", async ({
    page,
  }) => {
    // メールを送付してコード入力へ進む。
    const email = `signin-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email });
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
  });

  test("未登録メールへ届いたコードを確認すると、誤ったコードでは理由を示して留まり、届いたコードで登録されて一覧へ進む", async ({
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

    // 誤ったコードを確認して、理由が示されたまま同じ画面に留まる。
    await page.getByPlaceholder(authText("otpCodePlaceholder")).fill("000000");
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(
      page.getByPlaceholder(authText("otpCodePlaceholder")),
    ).toHaveAccessibleDescription(authText("fieldError.code.expiredOrInvalid"));
    await expect(page).toHaveURL(/\/signin$/);

    // 認証リンクのないメールのコードを確認して登録を完了する。
    const message = await getEmailFromMailpit(email, previous);
    expect(message.html).not.toMatch(/href\s*=|ConfirmationURL/i);
    const code = await getOtpCodeFromMailpit(email, previous);
    await page.getByPlaceholder(authText("otpCodePlaceholder")).fill(code);
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/rounds$/);
  });

  test("コード入力の再送は、60秒の待機の後に押せ、再送で届いた新しいコードで入れる", async ({
    page,
  }) => {
    // アプリの待機と認証サービスの送付の間隔(どちらも60秒)を、実際の時間で待つ。
    test.slow();
    // 実物のチェックは、送信のたびのやり直しで新しい結果を渡す。モックにも同じ取り直しをさせる。
    await page.addInitScript(() => {
      Object.assign(window, { e2eTurnstileReissueOnReset: true });
    });
    const email = `resend-${randomUUID()}@aims.test`;
    await createConfirmedUser({ email });
    const previous = await mailIds(email);
    await page.goto("/signin");
    await waitForHydration(page);
    await page.getByPlaceholder(authText("emailPlaceholder")).fill(email);
    await waitForTurnstileToken(page, 1);
    await page.getByRole("button", { name: authText("emailContinue") }).click();
    await getOtpCodeFromMailpit(email, previous);
    const afterFirst = await mailIds(email);

    // 待機が明けた「再送」を押して、新しいコードを受け取る。
    const resend = page.getByRole("button", {
      name: authText("otpResend"),
      exact: true,
    });
    await expect(resend).toBeEnabled({ timeout: 70_000 });
    await waitForTurnstileToken(page, 2);
    await resend.click();
    const code = await getOtpCodeFromMailpit(email, afterFirst);

    // 新しいコードを確認して、ホームへ進む。
    await page.getByPlaceholder(authText("otpCodePlaceholder")).fill(code);
    await page
      .getByRole("button", { name: authText("otpVerify"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/rounds$/);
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
    expect(await readStoredSession(page.context())).toBeNull();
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
});

test.describe("サインインしていないとき、サインインが切れたとき", () => {
  test("未認証でラウンドの開始画面を開くと、開いた画面を遷移元に付けてサインイン画面へ移動する", async ({
    page,
  }) => {
    // 代表として/rounds/newを開く。
    await page.goto("/rounds/new");

    await expect(page).toHaveURL(/\/signin\?returnTo=%2Frounds%2Fnew$/);
  });

  test("サーバー側でセッションを無効にされた後に、アクセストークンの期限を過ぎると、開いていた画面を遷移元に付けてサインイン画面へ移動する", async ({
    page,
  }) => {
    const email = `nav-revoked-return-${Date.now()}-${randomUUID().slice(0, 8)}@aims.test`;
    await page.clock.install();
    await createUserAndSignIn(page, { email });
    await page.goto("/rounds/new");
    await waitForHydration(page);
    await revokeAllSessions({ email });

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

  test("この端末でサインアウトしても、同じ利用者の他の端末のサインインは続く", async ({
    page,
    browser,
  }) => {
    const email = `signout-other-${Date.now()}@aims.test`;
    await createUserAndSignIn(page, { email });
    await waitForHydration(page);
    const other = await signInOnOtherDevice(browser, { email });

    // この端末でサインアウトして、サインイン画面へ移る。
    const { confirmButton } = await openSignOutDialog(page);
    await confirmButton.click();
    await expect(page).toHaveURL(/\/signin$/);

    // 他の端末は、アクセストークンの期限を過ぎても更新でき、サインインしたままである。
    await expectStillSignedIn(other.page);
    await other.context.close();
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
      const message = await getEmailFromMailpit(email, previous);
      expect(message.subject).toContain("認証コード");
      expect(message.html).toMatch(/>\s*\d{6}\s*</);
      expect(message.html).toContain("15分");
      expect(message.html).toContain("心当たりがない場合");
      expect(message.html).not.toMatch(/href\s*=|ConfirmationURL/i);
    } finally {
      await client.auth.stopAutoRefresh();
    }
  });
});
