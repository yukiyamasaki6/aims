import { type ReactNode, useState } from "react";
import { createFakeAccountSummaryStore } from "@/features/auth/application/account-summary-store-test-helpers";
import { createChangeEmail } from "@/features/auth/application/change-email";
import type { DeleteAccount } from "@/features/auth/application/delete-account";
import { createLinkGoogle } from "@/features/auth/application/link-google";
import {
  createFakeEmailIdentityPreparation,
  createFakeLinkGoogleAuthenticator,
} from "@/features/auth/application/link-google-test-helpers";
import { createSession } from "@/features/auth/application/session";
import { createBrowserIdentityStore } from "@/features/auth/infrastructure/browser-identity-store";
import { createSupabaseAuth } from "@/features/auth/infrastructure/supabase-auth";
import {
  type AccountProcedures,
  AccountProceduresProvider,
} from "@/features/auth/ui/account-procedures-context";
import { SessionProvider } from "@/features/auth/ui/session-context";
import { createBrowserClock } from "@/lib/clock/infrastructure/browser-clock";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";
import { createClient } from "@/lib/supabase/infrastructure/client";

import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/lib/viewport/fake-viewport-test-helpers";
import MainLayout from "./layout";

const settingsText = translatorFor("settings");

// 入口のテスト。SDK(@supabase/ssr)と、ブラウザの保存先(localStorage)・場所(location)の境界だけを差し替え、
// 手続き、実装、画面、確認ダイアログ、左パネルは実物を通す。
const supabase = vi.hoisted(() => {
  const listeners: Array<
    (event: string, session: { user: { id: string } } | null) => void
  > = [];
  return {
    listeners,
    signOut: vi.fn(),
    getSession: vi.fn(),
    createBrowserClient: vi.fn(),
  };
});
// 画面のパッケージのパスの読み出しは、アプリの外では得られないため、jsdomの実の場所のパスを返す偽に差し替える。
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

// 各経路のページは、それぞれのテストで確かめるため、どのページかだけを描く代役に差し替える。
vi.mock("./rounds/page", () => ({ default: () => <p>ホームのページ</p> }));
vi.mock("./rounds/history/page", () => ({
  default: () => <p>点数一覧のページ</p>,
}));
vi.mock("./rounds/new/page", () => ({
  default: () => <p>ラウンドの開始のページ</p>,
}));
vi.mock("./rounds/[id]/page", () => ({
  default: () => <p>ラウンドの詳細のページ</p>,
}));
vi.mock("./teams/page", () => ({ default: () => <p>チームの一覧のページ</p> }));
vi.mock("./teams/new/page", () => ({
  default: () => <p>チームの追加のページ</p>,
}));
vi.mock("./teams/[id]/page", () => ({
  default: () => <p>チームの画面のページ</p>,
}));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: supabase.createBrowserClient.mockImplementation(() => ({
    auth: {
      signOut: supabase.signOut,
      getSession: supabase.getSession,
      onAuthStateChange: (listener: (typeof supabase.listeners)[number]) => {
        supabase.listeners.push(listener);
        // 解除すると、実際にこのリスナーへ以降の出来事が届かなくなる(解除後の出来事を観測するため)。
        const unsubscribe = () => {
          supabase.listeners.splice(supabase.listeners.indexOf(listener), 1);
        };
        return { data: { subscription: { unsubscribe } } };
      },
    },
  })),
}));

// アプリの入口が渡す設定の手続き。設定パネルの中身はそれぞれのテストで確かめるため、認証サービスと記録は偽物にする。
function createProcedures(): AccountProcedures {
  const summary = {
    userId: "user-1",
    email: "user@example.com",
    google: null,
  };
  const summaries = createFakeAccountSummaryStore(summary);
  const connectivity = createFakeConnectivity();
  return {
    changeEmail: createChangeEmail({
      authenticator: createSupabaseAuth(createClient),
      connectivity,
      clock: createBrowserClock(),
    }),
    deleteAccount: {} as DeleteAccount,
    linkGoogle: createLinkGoogle({
      authenticator: createFakeLinkGoogleAuthenticator(summary),
      emailIdentity: createFakeEmailIdentityPreparation(),
      summaries,
      connectivity,
    }),
    summaries,
  };
}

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
  const [procedures] = useState(createProcedures);
  return (
    <IntlTestProvider>
      <SessionProvider session={session}>
        <AccountProceduresProvider procedures={procedures}>
          {children}
        </AccountProceduresProvider>
      </SessionProvider>
    </IntlTestProvider>
  );
}

const IDENTITY_KEY = "aims:local-user-id";

// location.replace・assignだけを差し替える。パス・クエリ・ハッシュは、jsdomの実の場所(履歴)を読む。設定パネルがhistory.pushStateでハッシュを書くため。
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
    reload: vi.fn(),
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

function renderLayout() {
  return render(<MainLayout />, { wrapper: SessionWrapper });
}

async function flush() {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  vi.clearAllMocks();
  viewport = installFakeViewport();
  supabase.listeners.length = 0;
  localStorage.clear();
  localStorage.setItem(IDENTITY_KEY, "user-1");
  supabase.getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1" } } },
    error: null,
  });
  setLocation("/rounds/new");
});

afterEach(() => {
  viewport.restore();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("MainLayout", () => {
  describe("表示", () => {
    it("Supabaseの環境変数が無くても、描画時に接続を作らず描画できる", () => {
      // Given
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

      // When
      const render = () =>
        renderToString(
          <SessionWrapper>
            <MainLayout />
          </SessionWrapper>,
        );

      // Then
      expect(render).not.toThrow();
    });
  });

  describe("画面", () => {
    const Id = "123e4567-e89b-12d3-a456-426614174000";

    it.each([
      ["/rounds", "ホームのページ"],
      ["/rounds/history", "点数一覧のページ"],
      ["/rounds/new", "ラウンドの開始のページ"],
      [`/rounds/${Id}`, "ラウンドの詳細のページ"],
      ["/teams", "チームの一覧のページ"],
      ["/teams/new", "チームの追加のページ"],
      [`/teams/${Id}`, "チームの画面のページ"],
    ])("パスが%sのとき、%sを描く", async (pathname, page) => {
      // Given
      setLocation(pathname);

      // When
      renderLayout();
      await flush();

      // Then
      expect(screen.getByText(page)).toBeInTheDocument();
    });

    it("履歴を積んでパスが変わると、新しいパスのページに描き替える", async () => {
      // Given
      setLocation("/rounds");
      const view = renderLayout();
      await flush();

      // When
      window.history.pushState(null, "", "/teams");
      view.rerender(<MainLayout />);

      // Then
      expect(screen.getByText("チームの一覧のページ")).toBeInTheDocument();
      expect(screen.queryByText("ホームのページ")).toBeNull();
    });
  });

  describe("セッションの見張り", () => {
    it("描いている間にセッションを失うと、今の場所を遷移元にしてサインインの画面へ移す", async () => {
      // Given
      setLocation("/rounds/new");
      renderLayout();
      await flush();

      // When
      act(() => {
        for (const listener of [...supabase.listeners])
          listener("SIGNED_OUT", null);
      });

      // Then
      expect(window.location.replace).toHaveBeenCalledWith(
        `/signin?returnTo=${encodeURIComponent("/rounds/new")}`,
      );
    });

    it("外した後は、セッションを失ってもサインインの画面へ移さない", async () => {
      // Given
      setLocation("/rounds/new");
      const view = renderLayout();
      await flush();

      // When
      view.unmount();
      act(() => {
        for (const listener of [...supabase.listeners])
          listener("SIGNED_OUT", null);
      });

      // Then
      expect(window.location.replace).not.toHaveBeenCalled();
    });
  });

  describe("設定パネル", () => {
    function panel() {
      return screen.queryByRole("dialog", { name: settingsText("title") });
    }

    it.each([
      ["#settings/account", true],
      ["", false],
    ])(
      "ハッシュが%sのとき、設定パネルを表示するのは%sである",
      async (hash, shown) => {
        // Given
        setLocation("/rounds/new", "", hash);

        // When
        renderLayout();
        await flush();

        // Then
        expect(panel() !== null).toBe(shown);
      },
    );
  });
});
