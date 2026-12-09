import { type ReactNode, useState } from "react";
import { createSession } from "@/features/auth/application/session";
import { createBrowserIdentityStore } from "@/features/auth/infrastructure/browser-identity-store";
import { createSupabaseAuth } from "@/features/auth/infrastructure/supabase-auth";
import { SessionProvider } from "@/features/auth/ui/session-context";
import { createBrowserClock } from "@/lib/clock/infrastructure/browser-clock";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";
import { createClient } from "@/lib/supabase/infrastructure/client";

import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { forwardRef, useImperativeHandle } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAccountSummaryStore } from "@/features/auth/application/account-summary-store-test-helpers";
import { createChangeEmail } from "@/features/auth/application/change-email";
import type { DeleteAccount } from "@/features/auth/application/delete-account";
import { createLinkGoogle } from "@/features/auth/application/link-google";
import {
  createFakeEmailIdentityPreparation,
  createFakeLinkGoogleAuthenticator,
  readingOf,
} from "@/features/auth/application/link-google-test-helpers";
import { createBrowserAccountSummaryStore } from "@/features/auth/infrastructure/browser-account-summary-store";
import {
  type AccountProcedures,
  AccountProceduresProvider,
} from "@/features/auth/ui/account-procedures-context";
import type { SettingsView } from "@/features/settings/domain/settings-location";
import type { SettingsRoute } from "@/features/settings/ui/use-settings-route";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/lib/viewport/fake-viewport-test-helpers";
import { SETTINGS_ACCOUNT_HASH } from "@/routes";
import { SettingsPanelEntry } from "./settings-panel-entry";

const authText = translatorFor("auth");
const settingsText = translatorFor("settings");

// 入口のテスト。SDK(@supabase/ssr)と、ブラウザの保存先(localStorage)・場所(location)の境界だけを差し替え、
// 手続き、実装、画面、確認ダイアログ、設定パネルは実物を通す。
const supabase = vi.hoisted(() => {
  const listeners: Array<
    (event: string, session: { user: { id: string } } | null) => void
  > = [];
  const unsubscribe = vi.fn();
  return {
    listeners,
    unsubscribe,
    signOut: vi.fn(),
    getSession: vi.fn(),
    updateUser: vi.fn(),
    verifyOtp: vi.fn(),
    createBrowserClient: vi.fn(),
    emit(event: string, session: { user: { id: string } } | null) {
      for (const listener of listeners) listener(event, session);
    },
  };
});
// 常駐の同期と取得の部品は、この入口の関心の外のため、何も描画しない代役に差し替える。
vi.mock("../op-sync-provider", () => ({ OpSyncProvider: () => null }));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: supabase.createBrowserClient.mockImplementation(() => ({
    auth: {
      signOut: supabase.signOut,
      getSession: supabase.getSession,
      updateUser: supabase.updateUser,
      verifyOtp: supabase.verifyOtp,
      onAuthStateChange: (listener: (typeof supabase.listeners)[number]) => {
        supabase.listeners.push(listener);
        // 解除すると、実際にこのリスナーへ以降の出来事が届かなくなる(解除後の出来事を観測するため)。
        const unsubscribe = () => {
          supabase.unsubscribe();
          supabase.listeners.splice(supabase.listeners.indexOf(listener), 1);
        };
        return { data: { subscription: { unsubscribe } } };
      },
    },
  })),
}));

// 同梱のお知らせは、入口が一覧へ渡す実データのため、テストでは2件に差し替える。
vi.mock("@/content/notice/notices", () => ({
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

// セキュリティチェックは外部のウィジェットのため、トークンを発行できる代役に差し替える。
const widget = vi.hoisted(() => ({
  onVerify: undefined as ((token: string | null) => void) | undefined,
  siteKey: undefined as string | undefined,
}));
vi.mock("@/features/auth/ui/turnstile", () => ({
  Turnstile: forwardRef<
    unknown,
    { siteKey: string; onVerify: (token: string | null) => void }
  >(function TurnstileStub({ siteKey, onVerify }, ref) {
    widget.onVerify = onVerify;
    widget.siteKey = siteKey;
    useImperativeHandle(ref, () => ({ reset: () => {} }));
    return null;
  }),
}));

// 入口が渡すセッションの手続きを、実物で組み立てて渡す(識別情報の記録は含まない)。
function SessionWrapper({ children }: { children: ReactNode }) {
  const [session] = useState(() =>
    createSession({
      authenticator: createSupabaseAuth(createClient),
      pageNavigation: createBrowserPageNavigation(),
      recordUser: { isRecordUser: () => true },
      identity: createBrowserIdentityStore(),
      clock: createBrowserClock(),
      connectivity: createFakeConnectivity(),
    }),
  );
  return (
    <IntlTestProvider>
      <SessionProvider session={session}>{children}</SessionProvider>
    </IntlTestProvider>
  );
}

const replace = vi.fn();
const assign = vi.fn();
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
    replace,
    assign,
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
    busy: false,
    open: vi.fn(),
    move: vi.fn(),
    back: vi.fn(),
    close: vi.fn(),
    onBusyChange: vi.fn(),
  };
}

const deleteAccount: DeleteAccount = {
  sendCode: vi.fn(async () => {}),
  verifyCode: vi.fn(async () => {}),
  tickCooldown: vi.fn(() => () => {}),
};

// アプリの入口が渡す手続き。メールアドレスの変更と概要の記録は実物、削除は偽物、Googleの行は認証サービスと記録を偽物にする。
const googleSummary = { userId: "user-1", email: null, google: null };
function createProcedures(): AccountProcedures {
  return {
    changeEmail: createChangeEmail({
      authenticator: createSupabaseAuth(createClient),
      connectivity: createFakeConnectivity(),
      clock: createBrowserClock(),
    }),
    deleteAccount,
    linkGoogle: createLinkGoogle({
      authenticator: createFakeLinkGoogleAuthenticator(
        readingOf(googleSummary),
      ),
      emailIdentity: createFakeEmailIdentityPreparation(),
      summaries: createFakeAccountSummaryStore(googleSummary),
      connectivity: createFakeConnectivity(),
    }),
    summaries: createBrowserAccountSummaryStore(createBrowserIdentityStore()),
  };
}

// 設定パネルの入口を、手続きの提供の下に描く。
function renderEntry(route: SettingsRoute) {
  const procedures = createProcedures();
  const rendered = render(
    <AccountProceduresProvider procedures={procedures}>
      <SettingsPanelEntry route={route} />
    </AccountProceduresProvider>,
    { wrapper: SessionWrapper },
  );
  const rerender = (next: SettingsRoute) =>
    rendered.rerender(
      <AccountProceduresProvider procedures={procedures}>
        <SettingsPanelEntry route={next} />
      </AccountProceduresProvider>,
    );
  return { ...rendered, rerender };
}

// 「メールアドレス」の行の値(変更のリンクの手前の領域)。
function emailValue() {
  return screen.getByRole("link", { name: settingsText("emailChange") })
    .parentElement?.previousElementSibling;
}

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  vi.clearAllMocks();
  viewport = installFakeViewport();
  supabase.listeners.length = 0;
  widget.onVerify = undefined;
  widget.siteKey = undefined;
  localStorage.clear();
  localStorage.setItem(IDENTITY_KEY, "user-1");
  supabase.getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1" } } },
    error: null,
  });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  setLocation("/rounds");
});

afterEach(() => {
  viewport.restore();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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

    it.each(["email", "delete-account"] as const)(
      "セキュリティチェックのサイトキーの環境変数が無くても、%sの画面を例外を投げずに描く",
      (view) => {
        // Given
        vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", undefined);

        // When
        const render = () => renderEntry(routeOf(view));

        // Then
        expect(render).not.toThrow();
      },
    );

    it("端末の記録があるとき、記録のメールアドレスを示す", () => {
      // Given
      localStorage.setItem(
        SUMMARY_KEY,
        JSON.stringify({
          userId: "user-1",
          email: "recorded@example.test",
          google: null,
        }),
      );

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
      localStorage.setItem(
        SUMMARY_KEY,
        JSON.stringify({
          userId: "user-1",
          email: "recorded@example.test",
          google: null,
        }),
      );

      // When
      renderEntry(routeOf("email"));

      // Then
      expect(
        screen.getByText(
          authText("changeEmailCurrent", { email: "recorded@example.test" }),
        ),
      ).toBeInTheDocument();
    });

    it("分類「アカウント」では、Googleの行の部品を渡して示す", () => {
      // Given
      // When
      renderEntry(routeOf("account"));

      // Then
      expect(
        screen.getByRole("button", { name: authText("linkGoogleAdd") }),
      ).toBeInTheDocument();
    });

    it("分類「お知らせ」では、入口が渡した全件を一覧に表示する", () => {
      // Given
      // When
      renderEntry(routeOf("notices"));

      // Then
      expect(screen.getByText("通常の案内です。")).toBeInTheDocument();
      expect(screen.getByText("重要な案内です。")).toBeInTheDocument();
    });

    it("Supabaseの環境変数が無くても、描画時に接続を作らず描画できる", () => {
      // Given
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

      // When
      const render = () =>
        renderToString(
          <SessionWrapper>
            <AccountProceduresProvider procedures={createProcedures()}>
              <SettingsPanelEntry route={routeOf("account")} />
            </AccountProceduresProvider>
          </SessionWrapper>,
        );

      // Then
      expect(render).not.toThrow();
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
