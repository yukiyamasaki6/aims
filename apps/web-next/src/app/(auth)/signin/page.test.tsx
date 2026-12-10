import "fake-indexeddb/auto";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RootClientEntry } from "../../root-client-entry";
import SignInPage from "./page";

const authText = translatorFor("auth");

// ページ全体の置き換え(window.location.replace)の境界。jsdomは文書の置き換えを実装していないため、場所ごと差し替える。
const page = vi.hoisted(() => ({ replace: vi.fn() }));

function setLocation(search = "") {
  vi.stubGlobal("location", {
    href: `http://localhost/signin${search}`,
    origin: "http://localhost",
    pathname: "/signin",
    search,
    hash: "",
    replace: page.replace,
  });
}

const auth = vi.hoisted(() => ({
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}));
const connection = vi.hoisted(() => ({
  createBrowserClient: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: connection.createBrowserClient,
}));

const widget = vi.hoisted(() => ({ siteKey: "", presses: 0 }));
vi.mock("@marsidev/react-turnstile", () => ({
  Turnstile: forwardRef<
    unknown,
    { siteKey: string; onSuccess: (token: string) => void }
  >(function TurnstileStub({ siteKey, onSuccess }, _ref) {
    widget.siteKey = siteKey;
    return (
      <button
        type="button"
        onClick={() => {
          widget.presses += 1;
          onSuccess(
            widget.presses === 1
              ? "captcha-token"
              : `captcha-token-${widget.presses}`,
          );
        }}
      >
        チェックを完了
      </button>
    );
  }),
}));

// アプリの入口(手続きの生成と提供)の下に描く。サイトキーは、入口が生成のときに環境変数から読む。
function Wrapper({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <RootClientEntry>{children}</RootClientEntry>
    </IntlTestProvider>
  );
}

function renderPage() {
  return render(<SignInPage />, { wrapper: Wrapper });
}

function submitButton() {
  return screen.getByRole("button", { name: authText("emailContinue") });
}

async function fillAndVerify(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByPlaceholderText("you@example.com"),
    "user@example.com",
  );
  await user.click(screen.getByRole("button", { name: "チェックを完了" }));
}

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

describe("サインイン画面の入口", () => {
  beforeEach(() => {
    viewport = installFakeViewport();
    widget.presses = 0;
    connection.createBrowserClient.mockImplementation(() => ({ auth }));
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    auth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: () => {} } },
    });
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "page-site-key");
    setLocation();
  });

  afterEach(() => {
    viewport.restore();
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("入口が読んだサイトキーを画面からウィジェットへ渡す", () => {
    // Given

    // When
    renderPage();

    // Then
    expect(submitButton()).toBeInTheDocument();
    expect(widget.siteKey).toBe("page-site-key");
  });

  it("サイトキーの環境変数が無くても例外を投げずに描画し、空のキーをウィジェットへ渡す", () => {
    // Given
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", undefined);
    widget.siteKey = "not rendered";

    // When
    renderPage();

    // Then
    expect(widget.siteKey).toBe("");
  });

  it("Supabaseの環境変数が無くても事前描画でき、接続を作らない", () => {
    // Given
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

    // When
    const html = renderToString(
      <Wrapper>
        <SignInPage />
      </Wrapper>,
    );

    // Then
    expect(html).toContain(authText("emailContinue"));
    expect(connection.createBrowserClient).not.toHaveBeenCalled();
  });

  it("遷移元付きのURLで開いた成功では、その遷移元へ遷移する", async () => {
    // Given
    setLocation("?returnTo=%2Frounds%2Fnew");
    auth.signInWithOtp.mockResolvedValue({ error: null });
    auth.verifyOtp.mockResolvedValue({
      data: { session: {}, user: { id: "user-1" } },
      error: null,
    });
    const user = userEvent.setup();
    renderPage();
    await fillAndVerify(user);

    // When
    await user.click(submitButton());
    await user.type(
      screen.getByPlaceholderText(authText("otpCodePlaceholder")),
      "123456",
    );
    await user.click(
      screen.getByRole("button", { name: authText("otpVerify") }),
    );

    // Then
    expect(page.replace).toHaveBeenCalledExactlyOnceWith("/rounds/new");
  });

  it("「Googleで続ける」を押すと、認証サービスへGoogleでの認証を頼む", async () => {
    // Given
    setLocation("?returnTo=%2Frounds%2Fnew");
    auth.signInWithOAuth.mockResolvedValue({ error: null });
    const user = userEvent.setup();
    renderPage();

    // When
    await user.click(
      screen.getByRole("button", { name: authText("googleContinue") }),
    );

    // Then
    expect(auth.signInWithOAuth).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ provider: "google" }),
    );
  });
});
