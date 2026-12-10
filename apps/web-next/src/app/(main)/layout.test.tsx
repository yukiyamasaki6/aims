import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RootClientEntry } from "../root-client-entry";
import MainLayout from "./layout";

const settingsText = translatorFor("settings");

// 入口のテスト。SDK(@supabase/ssr)と、ブラウザの場所(location)の境界だけを差し替え、入口の組み立て、手続き、左のパネル、設定パネルは実物を通す。
const supabase = vi.hoisted(() => {
  const listeners: Array<
    (event: string, session: { user: { id: string } } | null) => void
  > = [];
  return { listeners, getSession: vi.fn(), createBrowserClient: vi.fn() };
});
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: supabase.createBrowserClient,
}));

// 画面のパッケージのパスの読み出しは、アプリの外では得られないため、jsdomの実の場所のパスを返す偽に差し替える。
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

// 能力の画面は、それぞれの単位のテストで確かめるため、どの画面かだけを描く代役に差し替える。
vi.mock("@/teams", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  TeamsScreen: () => <p>チームの一覧の画面</p>,
  TeamAddScreen: () => <p>チームの追加の画面</p>,
  TeamScreen: () => <p>チームの画面</p>,
}));
vi.mock("@/rounds", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  RoundsHomeScreen: () => <p>ラウンドのホームの画面</p>,
  RoundStartScreen: () => <p>ラウンドの開始の画面</p>,
  RoundDetailScreen: () => <p>ラウンドの詳細の画面</p>,
}));
vi.mock("@/history", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HistoryScreen: () => <p>履歴の画面</p>,
}));

// location.replace・reloadだけを差し替える。パス・クエリ・ハッシュは、jsdomの実の場所(履歴)を読む。設定パネルがhistory.pushStateでハッシュを書くため。
function setLocation(pathname: string, hash = "") {
  window.history.replaceState(null, "", pathname + hash);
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

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <RootClientEntry>{children}</RootClientEntry>
    </IntlTestProvider>
  );
}

function renderLayout() {
  return render(<MainLayout />, { wrapper: Wrapper });
}

async function flush() {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

// 認証サービスのサインインの出来事を、購読している全ての手続きへ届ける。
function emit(event: string, userId: string | null) {
  act(() => {
    for (const listener of [...supabase.listeners])
      listener(event, userId === null ? null : { user: { id: userId } });
  });
}

const IDENTITY_KEY = "aims:local-user-id";

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  supabase.listeners.length = 0;
  supabase.createBrowserClient.mockImplementation(() => ({
    auth: {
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
  }));
  supabase.getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1" } } },
    error: null,
  });
  localStorage.setItem(IDENTITY_KEY, "user-1");
  setLocation("/rounds/new");
});

afterEach(() => {
  viewport.restore();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("MainLayout", () => {
  describe("表示", () => {
    it("Supabaseの環境変数が無くても、描画時に接続を作らず描画できる", () => {
      // Given
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

      // When
      const html = renderToString(
        <Wrapper>
          <MainLayout />
        </Wrapper>,
      );

      // Then
      expect(html).not.toBe("");
      expect(supabase.createBrowserClient).not.toHaveBeenCalled();
    });
  });

  describe("画面", () => {
    const Id = "123e4567-e89b-12d3-a456-426614174000";

    it.each([
      ["/teams", "チームの一覧の画面"],
      ["/teams/new", "チームの追加の画面"],
      [`/teams/${Id}`, "チームの画面"],
    ])("パスが%sのとき、%sを描く", async (pathname, name) => {
      // Given
      setLocation(pathname);

      // When
      renderLayout();
      await flush();

      // Then
      expect(screen.getByText(name)).toBeInTheDocument();
    });

    it("パスが/roundsのとき、左のパネルの中に、ラウンドのホームの画面を描く", async () => {
      // Given
      setLocation("/rounds");

      // When
      renderLayout();
      await flush();

      // Then
      expect(screen.getByText("ラウンドのホームの画面")).toBeInTheDocument();
      // 左のパネルは、幅ごとの2つの枠(ドロワーと縦の列)に同じ項目を描く。
      expect(
        screen.getAllByRole("link", {
          name: translatorFor("navigation")("leftPanelSettings"),
        }).length,
      ).toBeGreaterThan(0);
    });

    it.each([
      ["/rounds/history", "履歴の画面"],
      ["/rounds/new", "ラウンドの開始の画面"],
      [`/rounds/${Id}`, "ラウンドの詳細の画面"],
    ])("パスが%sのとき、%sを描く", async (pathname, name) => {
      // Given
      setLocation(pathname);

      // When
      renderLayout();
      await flush();

      // Then
      expect(screen.getByText(name)).toBeInTheDocument();
    });

    it("履歴を積んでパスが変わると、新しいパスの画面に描き替える", async () => {
      // Given
      setLocation("/teams/new");
      const view = renderLayout();
      await flush();

      // When
      window.history.pushState(null, "", "/teams");
      view.rerender(<MainLayout />);

      // Then
      expect(screen.getByText("チームの一覧の画面")).toBeInTheDocument();
      expect(screen.queryByText("チームの追加の画面")).toBeNull();
    });
  });

  describe("セッションの見張り", () => {
    it("サインインしていない端末でラウンドのホームから起動すると、ホームを遷移元にしてサインインの画面へ移す", async () => {
      // Given
      supabase.getSession.mockResolvedValue({
        data: { session: null },
        error: null,
      });
      localStorage.removeItem(IDENTITY_KEY);
      setLocation("/rounds");

      // When
      renderLayout();
      await flush();
      emit("INITIAL_SESSION", null);

      // Then
      expect(window.location.replace).toHaveBeenCalledWith(
        `/signin?returnTo=${encodeURIComponent("/rounds")}`,
      );
    });

    it("描いている間にセッションを失うと、今の場所を遷移元にしてサインインの画面へ移す", async () => {
      // Given
      setLocation("/rounds/new", "#settings/account");
      renderLayout();
      await flush();

      // When
      emit("SIGNED_OUT", null);

      // Then
      expect(window.location.replace).toHaveBeenCalledWith(
        `/signin?returnTo=${encodeURIComponent("/rounds/new#settings/account")}`,
      );
    });

    it("外した後は、セッションを失ってもサインインの画面へ移さない", async () => {
      // Given
      const view = renderLayout();
      await flush();

      // When
      view.unmount();
      emit("SIGNED_OUT", null);

      // Then
      expect(window.location.replace).not.toHaveBeenCalled();
    });
  });

  // 記録の利用者は、記録の持ち主(`rounds`)の利用者である。開始のときに、端末の識別情報から決める。
  describe("記録の利用者", () => {
    it("端末に記録した利用者と同じ利用者のサインインの通知では、読み込み直さない", async () => {
      // Given
      renderLayout();
      await flush();

      // When
      emit("SIGNED_IN", "user-1");
      emit("INITIAL_SESSION", "user-1");

      // Then
      expect(window.location.reload).not.toHaveBeenCalled();
      expect(localStorage.getItem(IDENTITY_KEY)).toBe("user-1");
    });

    it.each([
      ["端末に別の利用者を記録している", "user-2"],
      ["端末に利用者の記録が無い", null],
    ])(
      "%sとき、サインインの通知で、新しい利用者を端末に記録して1度だけ読み込み直す",
      async (_name, recorded) => {
        // Given
        if (recorded === null) localStorage.removeItem(IDENTITY_KEY);
        else localStorage.setItem(IDENTITY_KEY, recorded);
        renderLayout();
        await flush();

        // When
        emit("SIGNED_IN", "user-1");
        emit("INITIAL_SESSION", "user-1");

        // Then
        expect(window.location.reload).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(IDENTITY_KEY)).toBe("user-1");
      },
    );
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
        setLocation("/rounds/new", hash);

        // When
        renderLayout();
        await flush();

        // Then
        expect(panel() !== null).toBe(shown);
      },
    );
  });
});
