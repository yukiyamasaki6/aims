import "fake-indexeddb/auto";
import { act, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SETTINGS_ACCOUNT_HASH } from "@/routes";
import type { SettingsRoute, SettingsView } from "@/shell";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RootClientEntry } from "../root-client-entry";
import { SettingsPanelEntry } from "./settings-panel-entry";

const authText = translatorFor("auth");
const settingsText = translatorFor("settings");

// 入口のテスト。SDK(@supabase/ssr)と、セキュリティチェックのウィジェット、ブラウザの場所(location)の境界だけを差し替え、
// 入口の組み立て、アカウントの手続き、項目の画面、設定パネルは実物を通す。
const supabase = vi.hoisted(() => ({
  createBrowserClient: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: supabase.createBrowserClient,
}));

// セキュリティチェックは外部のウィジェットのため、何も描画しない代役に差し替える。
vi.mock("@marsidev/react-turnstile", () => ({
  Turnstile: () => null,
}));

// 同梱のお知らせは、入口が一覧へ渡す実データのため、テストでは2件に差し替える。
vi.mock("@/content", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notices: [
    {
      publishedAt: "2026-12-01T09:00:00+09:00",
      importance: "normal",
      persistence: "permanent",
      body: "通常の案内です。",
    },
    {
      publishedAt: "2026-12-02T09:00:00+09:00",
      importance: "important",
      persistence: "temporary",
      body: "重要な案内です。",
    },
  ],
}));

const IDENTITY_KEY = "aims:local-user-id";
const SUMMARY_KEY = "aims:account-summary";

// location.replace・assignだけを差し替える。パス・クエリ・ハッシュは、jsdomの実の場所(履歴)を読む。戻りの書き換えがhistory.replaceStateで行われるため。
function setLocation(pathname: string, search = "", hash = "") {
  window.history.replaceState(null, "", pathname + search + hash);
  const real = window.location;
  vi.stubGlobal("location", {
    get href() {
      return real.href;
    },
    origin: "http://localhost",
    replace: vi.fn(),
    assign: vi.fn(),
    get pathname() {
      return real.pathname;
    },
    get search() {
      return real.search;
    },
    get hash() {
      return real.hash;
    },
  });
}

function routeOf(view: SettingsView | null): SettingsRoute {
  return {
    view,
    open: vi.fn(),
    move: vi.fn(),
    back: vi.fn(),
    close: vi.fn(),
  };
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <RootClientEntry>{children}</RootClientEntry>
    </IntlTestProvider>
  );
}

// 設定パネルの入口を、アプリの入口の下に描く。
function renderEntry(route: SettingsRoute) {
  const rendered = render(<SettingsPanelEntry route={route} />, {
    wrapper: Wrapper,
  });
  const rerender = (next: SettingsRoute) =>
    rendered.rerender(<SettingsPanelEntry route={next} />);
  return { ...rendered, rerender };
}

function recordSummary(email: string | null) {
  localStorage.setItem(
    SUMMARY_KEY,
    JSON.stringify({ userId: "user-1", email, google: null }),
  );
}

// 「メールアドレス」の行の値(変更のリンクの手前の領域)。
function emailValue() {
  return screen.getByRole("link", { name: settingsText("emailChange") })
    .parentElement?.previousElementSibling;
}

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  supabase.createBrowserClient.mockImplementation(() => ({
    auth: {
      getSession: supabase.getSession,
      getUser: supabase.getUser,
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  }));
  supabase.getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1" } } },
    error: null,
  });
  // 読み直しは失敗させ、行は端末の記録のままにする。
  supabase.getUser.mockResolvedValue({
    data: { user: null },
    error: new Error("unavailable"),
  });
  localStorage.setItem(IDENTITY_KEY, "user-1");
  setLocation("/rounds");
});

afterEach(() => {
  viewport.restore();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("SettingsPanelEntry", () => {
  describe("表示", () => {
    it.each([
      ["email", "changeEmailTitle"],
      ["delete-account", "deleteAccountTitle"],
    ] as const)(
      "%sの表示では、項目の画面の見出し(%s)を表示し、サインアウトの行は表示しない",
      (view, title) => {
        // Given
        // When
        renderEntry(routeOf(view));

        // Then
        expect(
          screen.getByRole("heading", { name: authText(title) }),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: authText("signOut") }),
        ).toBeNull();
      },
    );

    it("分類「アカウント」では、サインアウトの行を表示する", () => {
      // Given
      // When
      renderEntry(routeOf("account"));

      // Then
      expect(
        screen.getByRole("button", { name: authText("signOut") }),
      ).toBeInTheDocument();
    });

    it("端末の記録があるとき、記録のメールアドレスを示す", () => {
      // Given
      recordSummary("recorded@example.test");

      // When
      renderEntry(routeOf("account"));

      // Then
      expect(emailValue()).toHaveTextContent("recorded@example.test");
    });

    it("端末の記録が無いとき、メールアドレスの値を空にする", () => {
      // Given
      // When
      renderEntry(routeOf("account"));

      // Then
      expect(emailValue()).toHaveTextContent("");
    });

    it("メールアドレスの変更の画面に、記録のメールアドレスを現在のメールアドレスとして示す", () => {
      // Given
      recordSummary("recorded@example.test");

      // When
      renderEntry(routeOf("email"));

      // Then
      expect(
        screen.getByText(
          authText("changeEmailCurrent", { email: "recorded@example.test" }),
        ),
      ).toBeInTheDocument();
    });

    it("分類「アカウント」では、Googleの行を示す", () => {
      // Given
      recordSummary(null);

      // When
      renderEntry(routeOf("account"));

      // Then
      expect(
        screen.getByRole("button", { name: authText("linkGoogleAdd") }),
      ).toBeInTheDocument();
    });

    it("分類「お知らせ」では、同梱のお知らせの全件を一覧に表示し、アカウントの項目を示さない", () => {
      // Given
      // When
      renderEntry(routeOf("notices"));

      // Then
      // 重要なお知らせは、画面の上部の帯にも出るため、パネルの中で探す。
      const panel = within(
        screen.getByRole("dialog", { name: settingsText("title") }),
      );
      expect(panel.getByText("通常の案内です。")).toBeInTheDocument();
      expect(panel.getByText("重要な案内です。")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: authText("signOut") }),
      ).toBeNull();
    });

    it("Supabaseの環境変数が無くても、描画時に接続を作らず描画できる", () => {
      // Given
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

      // When
      const render = () =>
        renderToString(
          <Wrapper>
            <SettingsPanelEntry route={routeOf("account")} />
          </Wrapper>,
        );

      // Then
      expect(render).not.toThrow();
      expect(supabase.createBrowserClient).not.toHaveBeenCalled();
    });

    it("閉じているときは、設定パネルを描かない", () => {
      // Given
      // When
      renderEntry(routeOf(null));

      // Then
      expect(
        screen.queryByRole("dialog", { name: settingsText("title") }),
      ).toBeNull();
    });
  });

  describe("Googleアカウントの追加の戻り", () => {
    it.each([
      ["codeの戻り", "?link-google=1&code=auth-code"],
      [
        "取り消しの戻り",
        "?link-google=1&error=access_denied&error_description=cancelled",
      ],
    ])(
      "印つきの%sで開くと、戻りを外したURLに書き換えてから、設定パネルを開く操作を1回呼ぶ",
      (_name, search) => {
        // Given
        setLocation("/rounds/new", search, SETTINGS_ACCOUNT_HASH);
        const route = routeOf(null);
        const searchAtOpen: string[] = [];
        vi.mocked(route.open).mockImplementation(() => {
          searchAtOpen.push(window.location.search + window.location.hash);
        });

        // When
        renderEntry(route);

        // Then
        expect(searchAtOpen).toEqual([""]);
        expect(window.location.pathname).toBe("/rounds/new");
      },
    );

    it.each([
      ["戻りが無い", ""],
      ["印の無いcodeの", "?code=auth-code"],
    ])("%sURLで開くと、URLを変えず、設定パネルを開かない", (_name, search) => {
      // Given
      setLocation("/rounds/new", search);
      const route = routeOf(null);

      // When
      renderEntry(route);

      // Then
      expect(window.location.search).toBe(search);
      expect(route.open).not.toHaveBeenCalled();
    });

    it("戻りの失敗は、分類「アカウント」のGoogleの行に1回だけ示す", async () => {
      // Given
      recordSummary(null);
      setLocation("/rounds/new", "?link-google=1&error=server_error");
      const entry = renderEntry(routeOf(null));
      entry.rerender(routeOf("account"));
      await screen.findByText(authText("failure.google_auth_failed"));
      entry.rerender(routeOf("notices"));

      // When
      entry.rerender(routeOf("account"));
      await act(async () => {});

      // Then
      expect(
        screen.queryByText(authText("failure.google_auth_failed")),
      ).toBeNull();
    });
  });
});
