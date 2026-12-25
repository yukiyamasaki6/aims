import "fake-indexeddb/auto";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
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
const profileText = translatorFor("profile");
const legalText = translatorFor("legal");
const settingsText = translatorFor("settings");

// 入口のテスト。SDK(@supabase/supabase-js)の接続と、セキュリティチェックのウィジェット、ブラウザの場所(location)の境界だけを差し替え、
// 入口の組み立て、アカウントの手続き、項目の画面、設定パネルは実物を通す。
const supabase = vi.hoisted(() => ({
  createClient: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClient: supabase.createClient,
}));

// セキュリティチェックは外部のウィジェットのため、何も描画しない代役に差し替える。
// 画面のパッケージのパスの読み出しは、アプリの外では得られないため、jsdomの実の場所のパスを返す偽に差し替える。
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

vi.mock("@marsidev/react-turnstile", () => ({
  Turnstile: () => null,
}));

// 同梱のお知らせは、入口が一覧へ渡す実データのため、テストでは2件に差し替える。
vi.mock("@/notice", async (importOriginal) => ({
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

// 端末のアカウントの概要の記録に、ユーザー名の写しを足す。
function writeUserNameCopy(userName: string | null) {
  localStorage.setItem(
    SUMMARY_KEY,
    JSON.stringify({
      userId: "user-1",
      email: "user@example.com",
      google: null,
      userName,
    }),
  );
}

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  supabase.createClient.mockImplementation(() => ({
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
  localStorage.setItem(
    SUMMARY_KEY,
    JSON.stringify({
      userId: "user-1",
      email: "user@example.com",
      google: null,
    }),
  );
  setLocation("/rounds");
});

afterEach(() => {
  viewport.restore();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("SettingsPanelEntry", () => {
  describe("表示", () => {
    it("分類「アカウント」では、サインアウトの行を表示する", () => {
      // Given
      // When
      renderEntry(routeOf("account"));

      // Then
      expect(
        screen.getByRole("button", { name: authText("signOut") }),
      ).toBeInTheDocument();
    });

    it("端末にユーザー名の写しがあれば、分類「アカウント」のユーザー名の行に、その名前と「変更」を、メールアドレスの行より前に表示する", () => {
      // Given
      writeUserNameCopy("佐藤");

      // When
      renderEntry(routeOf("account"));

      // Then
      const row = screen.getByText("佐藤").parentElement as HTMLElement;
      expect(row).toHaveTextContent(profileText("userName"));
      expect(row).toHaveTextContent(settingsText("userNameChange"));
      expect(
        row.compareDocumentPosition(
          screen.getByText(settingsText("emailRow")),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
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

    it("分類「規約」では、利用規約とプライバシーポリシーのリンクを表示し、アカウントの項目を示さない", () => {
      // Given
      // When
      renderEntry(routeOf("legal"));

      // Then
      const panel = within(
        screen.getByRole("dialog", { name: settingsText("title") }),
      );
      for (const kind of ["terms", "privacy"] as const) {
        expect(
          panel.getByRole("link", { name: legalText(kind) }),
        ).toBeInTheDocument();
      }
      expect(
        screen.queryByRole("button", { name: authText("signOut") }),
      ).toBeNull();
    });
  });

  describe("Googleアカウントの追加の戻り", () => {
    it("印つきのcodeの戻りで開くと、戻りを外したURLに書き換えてから、設定パネルを開く操作を1回呼ぶ", () => {
      // Given
      setLocation(
        "/rounds/new",
        "?link-google=1&code=auth-code",
        SETTINGS_ACCOUNT_HASH,
      );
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
    });
  });
});
