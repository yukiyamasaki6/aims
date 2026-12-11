import {
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { resetOtpSendInterval } from "./auth-db";
import { getOtpCodeFromMailpit, mailIds } from "./mailpit";
import { AUTH_STORAGE_KEY, readStoredTokens } from "./stored-session";
import { waitForTurnstileToken } from "./turnstile";

const authText = translatorFor("auth");
const navigationText = translatorFor("navigation");
const settingsText = translatorFor("settings");

// ケースの利用者の印となる認証状態のファイル。これを指定したケースには、自動のfixture(caseUser)がケースごとに使い捨ての利用者を作ってサインインさせる。ファイルの中身は使わない。
export const CASE_USER_STATE_PATH = "playwright/.auth/case-user.json";

// ハイドレーション完了前にクリック・入力すると、ハンドラ未接続で空振り
// したり、直後の再描画で入力値が消えたりすることがある（e2eで確認済み）。
// ハードナビゲーション（page.goto）直後に操作する前に、各画面のクライアント
// コンポーネントが立てるdata-hydrated属性を待つ。
export async function waitForHydration(page: Page): Promise<void> {
  await expect(page.locator('[data-hydrated="true"]')).toBeAttached();
}

// CASE_USER_STATE_PATHを指定したケースの利用者のメールアドレス。自動のfixture(caseUser)が記録する。
let caseUserEmail: { testId: string; email: string } | undefined;
export function setCaseUserEmail(email: string) {
  caseUserEmail = { testId: test.info().testId, email };
}
export function getCaseUserEmail(): string {
  if (caseUserEmail?.testId !== test.info().testId) {
    throw new Error(
      "No case user. Use the case user state (CASE_USER_STATE_PATH) so that the caseUser fixture prepares one.",
    );
  }
  return caseUserEmail.email;
}

// 管理APIで、確認済みの利用者を直接作る(既にあればそのまま)。画面を通した登録は、account.spec.tsが確かめる。
export async function createConfirmedUser(input: {
  email: string;
  storedPassword?: string;
}): Promise<void> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !secretKey) {
    throw new Error("Missing Supabase environment variables in e2e helper.");
  }

  const supabase = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { error } = await supabase.auth.admin.createUser({
    email: input.email,
    ...(input.storedPassword ? { password: input.storedPassword } : {}),
    email_confirm: true,
  });
  if (error && !/already been registered|already exists/i.test(error.message)) {
    throw error;
  }
}

// アプリのブラウザの接続と同じ名前・形でセッションを保存する、準備用の接続。保存の形はSDKに任せ、保存した値をブラウザへ渡す。
function storedSessionClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !publicKey) {
    throw new Error("Missing Supabase environment variables in e2e helper.");
  }
  const stored = new Map<string, string>();
  const supabase = createClient(supabaseUrl, publicKey, {
    auth: {
      storageKey: AUTH_STORAGE_KEY,
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => {
          stored.set(key, value);
        },
        removeItem: (key) => {
          stored.delete(key);
        },
      },
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const storedSession = () => {
    const value = stored.get(AUTH_STORAGE_KEY);
    if (!value) throw new Error("No session stored by the SDK.");
    return value;
  };
  return { supabase, storedSession };
}

let preparationOrder = 0;
// contextごとの、保存を空にする指定を持つ最新の準備の順番。
const clearingOrders = new WeakMap<BrowserContext, number>();

// セッションと端末の利用者の記憶とアカウントの概要を、準備の後に最初に読み込む文書で1回だけ書く。アプリがサインアウトで消したものは戻さない。
// 記憶が空か別の利用者のままだと、アプリが利用者の切り替えとして最初の画面を読み込み直し、テストの操作と競合する。
// 概要は、画面でのサインインならサインインの通知が書く(起動時の復元では書かない)ため、同じ内容(Googleは結び付いていない)を書く。
// Playwrightは初期化スクリプトの実行順を定めないため、後の準備の優先と保存の消去は、準備の順番で判定する。
async function storeSession(
  context: BrowserContext,
  appUrl: string,
  prepared: { userId: string; email: string; session: string },
  clearStorage: boolean,
): Promise<void> {
  const order = ++preparationOrder;
  if (clearStorage) clearingOrders.set(context, order);
  await context.addInitScript(
    ({ origin, userId, email, session, sessionKey, order, clearBefore }) => {
      if (location.origin !== origin) return;
      const applied = Number(localStorage.getItem("aims:e2e-prepared") ?? 0);
      if (applied >= order) return;
      if (applied < clearBefore) localStorage.clear();
      localStorage.setItem("aims:e2e-prepared", String(order));
      localStorage.setItem(sessionKey, session);
      localStorage.setItem("aims:local-user-id", userId);
      localStorage.setItem(
        "aims:account-summary",
        JSON.stringify({ userId, email, google: null }),
      );
    },
    {
      origin: new URL(appUrl).origin,
      ...prepared,
      sessionKey: AUTH_STORAGE_KEY,
      order,
      clearBefore: clearingOrders.get(context) ?? 0,
    },
  );
}

// UI認証が検証対象でないケースの新しいcontextへ、実SDKが作ったセッションを渡す。
export async function prepareConfirmedUserSession(
  context: BrowserContext,
  appUrl: string,
  input: { email: string },
  options?: { clearStorage?: boolean },
): Promise<string> {
  await createConfirmedUser(input);
  const { supabase, storedSession } = storedSessionClient();
  try {
    const { data, error } = await signInWithEmailOtp(supabase, input.email);
    if (error || !data.user || !data.session)
      throw new Error(
        `OTP verification failed: ${error?.code ?? "missing user"}`,
      );
    testSessions().set(input.email, {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    await storeSession(
      context,
      appUrl,
      { userId: data.user.id, email: input.email, session: storedSession() },
      options?.clearStorage ?? false,
    );
    return data.user.id;
  } finally {
    await supabase.auth.stopAutoRefresh();
  }
}

// 準備のAPIで既に確認済みのセッション(testUserSession)を、メールを送らずにcontextへ渡す。
// UIのサインインが検証対象でない端末で、同じ宛先への2通目の送信間隔待ちを避ける。
export async function injectStoredSession(
  context: BrowserContext,
  appUrl: string,
  email: string,
): Promise<void> {
  const stored = testUserSession(email);
  if (!stored) throw new Error(`No stored session for ${email}.`);
  const { supabase, storedSession } = storedSessionClient();
  try {
    const { data, error } = await supabase.auth.setSession(stored);
    if (error || !data.user)
      throw new Error(
        `Session injection failed: ${error?.code ?? "missing user"}`,
      );
    await storeSession(
      context,
      appUrl,
      { userId: data.user.id, email, session: storedSession() },
      false,
    );
  } finally {
    await supabase.auth.stopAutoRefresh();
  }
}

// サインインを押し、一覧(`/rounds`配下)へ移って水和するまで待つ。
export async function clickSignInAndAwaitRounds(
  page: Page,
  signInButton: Locator,
): Promise<void> {
  await signInButton.click();
  await expect(page).toHaveURL(/\/rounds/);
  await waitForHydration(page);
}

// 確認済みの利用者を管理APIで作り(既にあればそのまま)、サインイン画面でコードを確認してサインインする。
export async function createUserAndSignIn(
  page: Page,
  input: { email: string },
): Promise<void> {
  await createConfirmedUser(input);

  await resetOtpSendInterval(input.email);
  await page.goto("/signin");
  await waitForHydration(page);
  await page.getByPlaceholder("you@example.com").fill(input.email);
  const previous = await mailIds(input.email);
  await waitForTurnstileToken(page, 1);
  await page.getByRole("button", { name: authText("emailContinue") }).click();
  await expect(
    page.getByPlaceholder(authText("otpCodePlaceholder")),
  ).toBeVisible();
  const code = await getOtpCodeFromMailpit(input.email, previous);
  await page.getByPlaceholder(authText("otpCodePlaceholder")).fill(code);
  await clickSignInAndAwaitRounds(
    page,
    page.getByRole("button", { name: authText("otpVerify"), exact: true }),
  );
  const tokens = await readStoredTokens(page.context());
  testSessions().set(input.email, {
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
  });
}

// 左パネルの設定の項目で設定パネルを開き、サインアウトを確認して、サインイン画面へ移ったことの確認で終わる。
// 画面を読み込み直さず、項目を押して開く(端末内のデータを保った経路を保つため)。設定パネルは水和の後に開くため、表示された時点でハンドラが接続済みである。
export async function signOutFromSettings(page: Page): Promise<void> {
  await page
    .getByRole("link", {
      name: navigationText("leftPanelSettings"),
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("dialog", { name: settingsText("title") }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#settings\/account$/);
  await page.getByRole("button", { name: authText("signOut") }).click();
  await page
    .getByRole("button", { name: authText("signOutConfirmLabel") })
    .click();
  await expect(page).toHaveURL(/\/signin/);
}

// UI認証が対象でない準備も公開OTPと実メールを使い、セッションを共有しない。
export async function signInWithEmailOtp(
  client: SupabaseClient,
  email: string,
) {
  const previous = await mailIds(email);
  await resetOtpSendInterval(email);
  const sent = await client.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, captchaToken: "test-captcha-token" },
  });
  if (sent.error) throw new Error(`OTP request failed: ${sent.error.code}`);
  const token = await getOtpCodeFromMailpit(email, previous);
  const result = await client.auth.verifyOtp({ email, token, type: "email" });
  const session = result.data.session;
  if (session && !testSessions().has(email))
    testSessions().set(email, {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
  return result;
}

let sessionScope = "";
const sessions = new Map<
  string,
  { access_token: string; refresh_token: string }
>();
function testSessions() {
  const current = test.info().testId;
  if (current !== sessionScope) {
    sessions.clear();
    sessionScope = current;
  }
  return sessions;
}
// 同じテスト内のデータ準備は、そのテストで実際に確認済みのOTPセッションを使う。
export function testUserSession(email: string) {
  return testSessions().get(email);
}
