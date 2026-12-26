import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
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

// 入口のテスト。SDK(@supabase/supabase-js)の接続と、ブラウザの場所(location)の境界だけを差し替え、入口の組み立て、手続き、左のパネル、設定パネルは実物を通す。
const supabase = vi.hoisted(() => {
  const listeners: Array<
    (event: string, session: { user: { id: string } } | null) => void
  > = [];
  return { listeners, getSession: vi.fn(), createClient: vi.fn() };
});
// 所属するチームの一覧の問い合わせへの応答と、一覧の問い合わせの回数。1つのチームの問い合わせは、`team`の応答を返す。
const teamsTable = vi.hoisted(() => ({
  rows: [] as { id: string; name: string; team_members: unknown[] }[],
  reads: 0,
  team: vi.fn<() => Promise<unknown>>(),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClient: supabase.createClient,
}));

// 画面のパッケージのパスの読み出しは、アプリの外では得られないため、jsdomの実の場所のパスを返す偽に差し替える。
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

// 能力の画面は、それぞれの単位のテストで確かめるため、どの画面かだけを描く代役に差し替える。
vi.mock("@/teams", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  TeamsScreen: () => <p>チームに参加の画面</p>,
  TeamJoinScreen: () => <p>チームの参加の画面</p>,
  TeamScreen: () => <p>チームの画面</p>,
}));
vi.mock("@/rounds", async (importOriginal) => {
  const { ScreenFrame } = await import("@/shell");
  return {
    ...(await importOriginal<object>()),
    RoundsHomeScreen: () => <p>ラウンドのホームの画面</p>,
    // 左のパネルを開くボタンは画面の枠が置くため、テストの起点の画面だけは枠を持つ。
    RoundStartScreen: () => (
      <ScreenFrame title="開始">
        <p>ラウンドの開始の画面</p>
      </ScreenFrame>
    ),
    RoundDetailScreen: () => <p>ラウンドの詳細の画面</p>,
    RoundJoinScreen: () => <p>ラウンドの参加の画面</p>,
  };
});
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

// teamsの問い合わせだけに応える接続の問い合わせ。IDで絞らない問い合わせを、一覧の問い合わせとする。ほかの表は、この入口のテストの範囲外で、読めない。
function fromTeams(table: string) {
  if (table !== "teams") throw new Error(`unexpected table: ${table}`);
  let filtered = false;
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_, method) {
        if (method === "then") {
          return (resolve: (value: unknown) => void) => {
            if (filtered) return void teamsTable.team().then(resolve);
            teamsTable.reads += 1;
            resolve({ data: [...teamsTable.rows], error: null, status: 200 });
          };
        }
        return () => {
          if (method === "eq") filtered = true;
          return builder;
        };
      },
    },
  );
  return builder;
}

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  supabase.listeners.length = 0;
  teamsTable.rows = [{ id: "team-1", name: "朝練", team_members: [] }];
  teamsTable.reads = 0;
  supabase.createClient.mockImplementation(() => ({
    from: fromTeams,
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
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("MainLayout", () => {
  describe("画面", () => {
    const Id = "123e4567-e89b-12d3-a456-426614174000";

    it.each([
      ["/teams", "チームに参加の画面"],
      ["/teams/join", "チームの参加の画面"],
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

    it("パスが/roundsのとき、ラウンドのホームの画面と、左のパネルを描く", async () => {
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
      ["/rounds/join", "ラウンドの参加の画面"],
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
      setLocation("/teams/join");
      const view = renderLayout();
      await flush();

      // When
      window.history.pushState(null, "", "/teams");
      view.rerender(<MainLayout />);

      // Then
      expect(screen.getByText("チームに参加の画面")).toBeInTheDocument();
      expect(screen.queryByText("チームの参加の画面")).toBeNull();
    });
  });

  describe("左のパネルの所属するチーム", () => {
    // 左のパネルは、ドロワーと縦の列に同じ行を描く。
    const rows = (name: string) => screen.queryAllByRole("link", { name });
    const navigationText = translatorFor("navigation");
    const buttons = (key: "leftPanelOpenMenu" | "leftPanelCloseMenu") =>
      screen.getAllByRole("button", { name: navigationText(key) });

    async function open() {
      const view = renderLayout();
      await flush();
      return view;
    }

    it("サインイン済みで開くと、一覧を1回読み、左のパネルに行を出す", async () => {
      // Given

      // When
      await open();

      // Then
      expect(teamsTable.reads).toBe(1);
      expect(rows("朝練")).toHaveLength(2);
    });

    it("ドロワーと列を開いても、パスが変わっても、一覧を読み直さない", async () => {
      // Given
      const user = userEvent.setup();
      const view = await open();
      const before = buttons("leftPanelOpenMenu");
      // 閉じるボタンは、ドロワー、列の順に並ぶ。
      await user.click(buttons("leftPanelCloseMenu")[1]);
      const railMenu = buttons("leftPanelOpenMenu").find(
        (button) => !before.includes(button),
      ) as HTMLElement;

      // When
      await user.click(railMenu);
      await user.click(buttons("leftPanelOpenMenu")[0]);
      window.history.pushState(null, "", "/teams");
      view.rerender(<MainLayout />);
      await flush();

      // Then
      expect(rows("朝練")).toHaveLength(2);
      expect(teamsTable.reads).toBe(1);
    });

    it("ドロワーの見出し「チーム」を押すと、ドロワーと列の両方で行と「チームに参加」が無くなり、ドロワーは開いたままである", async () => {
      // Given
      const user = userEvent.setup();
      await open();
      await user.click(buttons("leftPanelOpenMenu")[0]);
      await flush();
      // jsdomはCSSを当てないため、開いたドロワーは本文領域のinertで確かめる。
      const inertBefore = document.querySelector("[inert]") !== null;
      expect(rows("チームに参加")).toHaveLength(2);

      // When
      await user.click(
        screen.getAllByRole("button", { name: "チーム" })[0] as HTMLElement,
      );

      // Then
      expect(rows("朝練")).toHaveLength(0);
      expect(rows("チームに参加")).toHaveLength(0);
      expect(inertBefore).toBe(true);
      expect(document.querySelector("[inert]")).not.toBeNull();
    });
  });

  describe("セッションの見張り", () => {
    it("描いている間にセッションを失うと、サインインの画面へ移す", async () => {
      // Given
      renderLayout();
      await flush();

      // When
      emit("SIGNED_OUT", null);

      // Then
      expect(window.location.replace).toHaveBeenCalledWith(
        expect.stringMatching(/^\/signin/),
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

  describe("設定パネル", () => {
    function panel() {
      return screen.queryByRole("dialog", { name: settingsText("title") });
    }

    it("ハッシュが#settings/accountのとき、設定パネルを表示する", async () => {
      // Given
      setLocation("/rounds/new", "#settings/account");

      // When
      renderLayout();
      await flush();

      // Then
      expect(panel()).not.toBeNull();
    });

    it("チームの詳細への移動を待つ間に設定を開くと、後から応答が届いても画面を移さず、設定パネルを開いたままにする", async () => {
      // Given
      const user = userEvent.setup();
      const reply = Promise.withResolvers<unknown>();
      teamsTable.team.mockReturnValue(reply.promise);
      renderLayout();
      await flush();
      await user.click(screen.getAllByRole("link", { name: "朝練" })[0]);
      await flush();
      expect(teamsTable.team).toHaveBeenCalledOnce();

      // When
      await user.click(
        screen.getAllByRole("link", {
          name: translatorFor("navigation")("leftPanelSettings"),
        })[0],
      );
      await act(async () =>
        reply.resolve({ data: null, error: null, status: 200 }),
      );
      await flush();

      // Then
      expect(window.location.pathname).toBe("/rounds/new");
      expect(panel()).not.toBeNull();
    });
  });
});
