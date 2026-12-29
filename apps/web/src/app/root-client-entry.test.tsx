import "fake-indexeddb/auto";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { forwardRef, useEffect } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignInScreen } from "@/account";
import { RecentActivity } from "@/history";
import { useUserNameInput } from "@/profile";
import {
  readRawStorage,
  seedRecordsOf,
} from "@/rounds/ledger/record-storage-test-helpers";
import {
  SIGNED_IN_ATTRIBUTE,
  SIGNED_IN_MARK_SCRIPT,
  useSession,
} from "@/session";
import { AppLink } from "@/shell";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { type DeviceStorage, referenceName } from "@/storage";
import type { createTeams } from "@/teams";
import { AUDIENCE_GATE_STYLE } from "./audience-gate";
import { HYDRATED_ATTRIBUTE, RootClientEntry } from "./root-client-entry";

// 入口のテスト。SDK(@supabase/supabase-js)の接続だけを差し替え、土台と能力の生成、提供、画面は実物を通す。
const supabase = vi.hoisted(() => ({
  createClient: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClient: supabase.createClient,
}));

// 入口が作る保存の取っ手を見るため、生成関数だけを包む(登録表と取っ手は実物)。
const storages = vi.hoisted((): DeviceStorage[] => []);
vi.mock("@/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/storage")>();
  return {
    ...actual,
    createStorage: () => {
      const storage = actual.createStorage();
      storages.push(storage);
      return storage;
    },
  };
});

// 入口が作るチームの操作を呼ぶため、生成関数だけを包む(操作は実物)。
const createdTeams = vi.hoisted((): ReturnType<typeof createTeams>[] => []);
vi.mock("@/teams", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/teams")>();
  return {
    ...actual,
    createTeams: (deps: Parameters<typeof actual.createTeams>[0]) => {
      const teams = actual.createTeams(deps);
      createdTeams.push(teams);
      return teams;
    },
  };
});

// 画面のパッケージのパスの読み出しは、アプリの外では得られないため、jsdomの実の場所のパスを返す偽に差し替える。
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

// セキュリティチェックのウィジェットは、渡されたサイトキーだけを記録する偽物にする。
const widget = vi.hoisted(() => ({ siteKey: null as string | null }));
vi.mock("@marsidev/react-turnstile", () => ({
  Turnstile: forwardRef<unknown, { siteKey: string }>(function TurnstileStub(
    { siteKey },
    _ref,
  ) {
    widget.siteKey = siteKey;
    return null;
  }),
}));

// 同梱のお知らせは、入口が読む実データのため、テストでは1件に差し替える。
vi.mock("@/notice", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notices: [
    {
      publishedAt: "2026-12-01T09:00:00+09:00",
      importance: "important",
      persistence: "permanent",
      body: "停止中です。",
    },
  ],
}));

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、タブ(補償しない)の偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  supabase.createClient.mockImplementation(() => ({
    auth: {
      getSession: supabase.getSession,
      onAuthStateChange: supabase.onAuthStateChange,
    },
    from: supabase.from,
    rpc: supabase.rpc,
  }));
  supabase.onAuthStateChange.mockReturnValue({
    data: { subscription: { unsubscribe: () => {} } },
  });
  supabase.getSession.mockResolvedValue({
    data: { session: null },
    error: null,
  });
});

afterEach(() => {
  viewport.restore();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  document.documentElement.removeAttribute(HYDRATED_ATTRIBUTE);
});

// user-1のセッションを持ち、どの問い合わせにも空の成功で応える接続にする。
function answerEveryQuery() {
  supabase.getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1" } } },
    error: null,
  });
  const filter = vi.fn();
  supabase.from.mockImplementation((table: string) => {
    const reply = { data: [], error: null, status: 200 };
    const builder: object = new Proxy(
      {},
      {
        get: (_, method) => {
          if (method === "then")
            return (resolve: (value: unknown) => void) => resolve(reply);
          return (...args: unknown[]) => {
            if (method === "eq") filter(table, ...args);
            return builder;
          };
        },
      },
    );
    return builder;
  });
  // 表と、`eq`の絞り込みの引数を観測する。
  return { filter };
}

describe("RootClientEntry", () => {
  describe("組み立て", () => {
    it("事前描画(サーバー側の描画)で生成しても、ブラウザの購読や大域の名前、接続に触れず、投げない", () => {
      // Given
      const addWindow = vi.spyOn(window, "addEventListener");
      const addDocument = vi.spyOn(document, "addEventListener");
      const pushState = vi.spyOn(window.history, "pushState");
      const replaceState = vi.spyOn(window.history, "replaceState");
      const getItem = vi.spyOn(Storage.prototype, "getItem");

      // When
      const html = renderToString(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );

      // Then
      expect(html).toContain("子要素");
      expect(addWindow).not.toHaveBeenCalled();
      expect(addDocument).not.toHaveBeenCalled();
      expect(pushState).not.toHaveBeenCalled();
      expect(replaceState).not.toHaveBeenCalled();
      expect(getItem).not.toHaveBeenCalled();
      expect(supabase.createClient).not.toHaveBeenCalled();
      expect(document.documentElement).not.toHaveAttribute(HYDRATED_ATTRIBUTE);
    });

    it("水和の後に、<html>へ水和の印を付ける", () => {
      // Given
      expect(document.documentElement).not.toHaveAttribute(HYDRATED_ATTRIBUTE);

      // When
      render(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );

      // Then
      expect(document.documentElement).toHaveAttribute(HYDRATED_ATTRIBUTE);
    });
  });

  describe("サインイン画面", () => {
    it("入口が環境変数から読んだサイトキーを、サインイン画面のセキュリティチェックへ渡す", () => {
      // Given
      vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "entry-site-key");

      // When
      render(
        <RootClientEntry>
          <SignInScreen />
        </RootClientEntry>,
      );

      // Then
      expect(widget.siteKey).toBe("entry-site-key");
    });
  });

  describe("退会の消去", () => {
    it("入口が作る保存で退会の消去を呼ぶと、その利用者の端末の記録と的・プリセットの写しを消し、ほかの利用者の記録は残す", async () => {
      // Given
      globalThis.indexedDB = new IDBFactory();
      await seedRecordsOf("user-a", "user-b");
      localStorage.setItem(referenceName("presets", "user-a"), "[]");
      storages.length = 0;
      render(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );

      // When
      await storages[0].eraseUser("user-a");

      // Then
      const owners = new Set(
        Object.values(await readRawStorage()).flatMap((rows) =>
          rows.map(({ value }) => (value as { userId?: string }).userId),
        ),
      );
      expect(owners.has("user-a")).toBe(false);
      expect(owners.has("user-b")).toBe(true);
      expect(
        localStorage.getItem(referenceName("presets", "user-a")),
      ).toBeNull();
    });
  });

  describe("ユーザー名の端末の写し", () => {
    // 認証サービスの通知を出せる偽物と、usersの行の読み込みの偽物を差す。
    function arrangeSignIn(name: string | null) {
      const listeners: ((event: string, session: unknown) => void)[] = [];
      const session = {
        access_token: "token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "user-1", email: "a@example.test", identities: [] },
      };
      supabase.getSession.mockResolvedValue({
        data: { session },
        error: null,
      });
      const read = vi.fn(async () => ({
        data: { name },
        error: null,
        status: 200,
      }));
      supabase.onAuthStateChange.mockImplementation(
        (listener: (event: string, session: unknown) => void) => {
          listeners.push(listener);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      );
      supabase.from.mockReturnValue({
        select: () => ({ eq: () => ({ maybeSingle: read }) }),
      });
      return {
        signIn: () => {
          for (const listener of listeners) listener("SIGNED_IN", session);
        },
        read,
      };
    }

    it("サインインの通知で、端末に写しが無ければ名前を読んで概要に書き、後の通知では読まない", async () => {
      // Given
      const rig = arrangeSignIn("佐藤");
      render(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );

      // When
      await act(async () => rig.signIn());
      await waitFor(() => expect(rig.read).toHaveBeenCalledTimes(1));
      await act(async () => rig.signIn());

      // Then
      const summary = JSON.parse(
        localStorage.getItem("aims:account-summary") ?? "{}",
      );
      expect(summary.userName).toBe("佐藤");
      expect(rig.read).toHaveBeenCalledTimes(1);
    });
  });

  describe("ユーザー名の変更", () => {
    function RenameButton() {
      const { save } = useUserNameInput();
      return (
        <button type="button" onClick={() => void save("鈴木")}>
          変更
        </button>
      );
    }

    it("ユーザー名を変えると、名前を持つチームの一覧を1回読み直す", async () => {
      // Given
      const user = userEvent.setup();
      answerEveryQuery();
      const readsOfTeams = () =>
        supabase.from.mock.calls.filter(([table]) => table === "teams").length;
      render(
        <RootClientEntry>
          <RenameButton />
        </RootClientEntry>,
      );
      expect(readsOfTeams()).toBe(0);

      // When
      await user.click(screen.getByRole("button", { name: "変更" }));

      // Then
      await waitFor(() => expect(readsOfTeams()).toBe(1));
      expect(supabase.from).toHaveBeenCalledWith("users");
    });
  });

  describe("チームの操作", () => {
    it("チームを操作すると、ラウンドの変更の受け付けとして、表示中の最近の活動を1回読み直す", async () => {
      // Given
      answerEveryQuery();
      createdTeams.length = 0;
      supabase.rpc.mockImplementation(async (name: string) => ({
        data: name === "rounds_list" ? { rounds: [], after: null } : null,
        error: null,
        status: 200,
      }));
      const readsOfRecent = () =>
        supabase.rpc.mock.calls.filter(([name]) => name === "rounds_list")
          .length;
      render(
        <RootClientEntry>
          <RecentActivity team={null} />
        </RootClientEntry>,
      );
      await waitFor(() => expect(readsOfRecent()).toBe(1));

      // When
      await act(async () => void (await createdTeams[0].deleteTeam("t-1")));

      // Then
      await waitFor(() => expect(readsOfRecent()).toBe(2));
    });
  });

  // 記録の利用者は、記録の持ち主(`rounds`)の利用者である。開始のときに、端末の識別情報から決める。
  describe("記録の利用者", () => {
    // セッションの見張りは、サインインの後の画面の集合が始める。入口が渡すセッションを、その代わりに始める。
    function SessionWatcher() {
      const session = useSession();
      useEffect(() => session.watch(), [session]);
      return null;
    }

    it("端末に別の利用者を記録しているとき、サインインの通知で、新しい利用者を端末に記録して1度だけ読み込み直す", async () => {
      // Given
      window.localStorage.setItem("aims:local-user-id", "user-2");
      const listeners: ((event: string, session: unknown) => void)[] = [];
      supabase.onAuthStateChange.mockImplementation(
        (listener: (event: string, session: unknown) => void) => {
          listeners.push(listener);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      );
      supabase.from.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { name: "佐藤" },
              error: null,
              status: 200,
            }),
          }),
        }),
      });
      const reload = vi.fn();
      vi.stubGlobal("location", {
        ...window.location,
        reload,
        replace: vi.fn(),
      });
      render(
        <RootClientEntry>
          <SessionWatcher />
        </RootClientEntry>,
      );
      const session = { user: { id: "user-1", identities: [] } };
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });

      // When
      await act(async () => {
        for (const listener of listeners) listener("SIGNED_IN", session);
        for (const listener of listeners) listener("INITIAL_SESSION", session);
      });

      // Then
      expect(reload).toHaveBeenCalledTimes(1);
      expect(window.localStorage.getItem("aims:local-user-id")).toBe("user-1");
    });
  });

  describe("告知", () => {
    it.each([
      { device: "利用者の記録の無い端末", userId: null },
      { device: "利用者を記録した端末", userId: "user-1" },
    ])(
      "$deviceで、通信が全て失敗しても、同梱のお知らせを画面の内容とともに表示する",
      async ({ userId }) => {
        // Given
        if (userId) window.localStorage.setItem("aims:local-user-id", userId);
        // お知らせはビルドに同梱されているため、全ての通信が失敗しても出る。
        supabase.getSession.mockRejectedValue(new TypeError("Failed to fetch"));
        vi.stubGlobal(
          "fetch",
          vi.fn(async (): Promise<Response> => {
            throw new TypeError("Failed to fetch");
          }),
        );

        // When
        render(
          <RootClientEntry>
            <p>子要素</p>
          </RootClientEntry>,
        );
        const body = await screen.findByText("停止中です。");

        // Then
        expect(body).toBeTruthy();
        expect(screen.getByText("子要素")).toBeTruthy();
      },
    );
  });

  describe("描く前の判定", () => {
    // 画面を描く前の判定の結果を、ルートレイアウトが<head>に置くスクリプトとスタイルで確かめる。
    function openDocument(url: string, userId: string | null) {
      window.history.replaceState(null, "", url);
      if (userId) window.localStorage.setItem("aims:local-user-id", userId);
      document.documentElement.removeAttribute(SIGNED_IN_ATTRIBUTE);
      new Function(SIGNED_IN_MARK_SCRIPT)();
      const style = document.createElement("style");
      style.textContent = AUDIENCE_GATE_STYLE;
      document.head.append(style);
      const replace = vi.fn();
      vi.stubGlobal("location", {
        href: window.location.href,
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        replace,
      });
      return { replace, cleanup: () => style.remove() };
    }

    afterEach(() => {
      document.documentElement.removeAttribute(SIGNED_IN_ATTRIBUTE);
    });

    it.each([
      [
        "サインインしていない端末",
        "/rounds/new?a=1#settings",
        null,
        "/signin?returnTo=%2Frounds%2Fnew%3Fa%3D1%23settings",
      ],
      [
        "サインインしていた端末",
        "/signin?returnTo=%2Fteams",
        "user-1",
        "/teams",
      ],
    ])(
      "%sで見せてはいけない画面(%s)を開くと、画面を隠したまま、ページ全体を置き換えて移る",
      (_name, url, userId, destination) => {
        // Given
        const page = openDocument(url, userId);

        // When
        render(
          <RootClientEntry>
            <p>子要素</p>
          </RootClientEntry>,
        );

        // Then
        expect(screen.getByText("子要素")).not.toBeVisible();
        expect(page.replace).toHaveBeenCalledExactlyOnceWith(destination);
        page.cleanup();
      },
    );

    it.each([
      ["サインインしていない端末", "/signin", null],
      ["サインインしていた端末", "/rounds/new", "user-1"],
      ["サインインしていない端末", "/", null],
      ["サインインしていた端末", "/", "user-1"],
    ])(
      "%sで見せてよい画面(%s)を開くと、画面を見せ、移らない",
      (_name, url, userId) => {
        // Given
        const page = openDocument(url, userId);

        // When
        render(
          <RootClientEntry>
            <p>子要素</p>
          </RootClientEntry>,
        );

        // Then
        expect(screen.getByText("子要素")).toBeVisible();
        expect(page.replace).not.toHaveBeenCalled();
        page.cleanup();
      },
    );

    it("文書を開いた後に端末の識別情報が消えると、次に開いた画面で判定し直す", () => {
      // Given
      const page = openDocument("/rounds", "user-1");
      const view = render(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );
      window.localStorage.removeItem("aims:local-user-id");
      window.history.pushState(null, "", "/teams");
      vi.stubGlobal("location", {
        href: "http://localhost/teams",
        pathname: "/teams",
        search: "",
        hash: "",
        replace: page.replace,
      });

      // When
      view.rerender(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );

      // Then
      expect(screen.getByText("子要素")).not.toBeVisible();
      expect(page.replace).toHaveBeenCalledExactlyOnceWith(
        "/signin?returnTo=%2Fteams",
      );
      page.cleanup();
    });
  });

  describe("サインイン後の画面の外との行き来", () => {
    it("チームの画面から、移動の持ち主を通らずに紹介画面へ出て、ブラウザの戻るで戻ると、チームを取得し直す", async () => {
      // Given
      const teamId = "123e4567-e89b-12d3-a456-426614174000";
      window.history.replaceState(null, "", `/teams/${teamId}`);
      window.localStorage.setItem("aims:local-user-id", "user-1");
      const { filter } = answerEveryQuery();
      const readsOfTeam = () =>
        filter.mock.calls.filter(
          ([table, , value]) => table === "teams" && value === teamId,
        ).length;
      const tree = () => (
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>
      );
      const view = render(tree());
      await waitFor(() => expect(readsOfTeam()).toBe(1));
      window.history.pushState(null, "", "/");
      view.rerender(tree());

      // When
      await act(async () => {
        const returned = new Promise((resolve) =>
          window.addEventListener("popstate", resolve, { once: true }),
        );
        window.history.back();
        await returned;
      });
      view.rerender(tree());

      // Then
      await waitFor(() => expect(readsOfTeam()).toBe(2));
    });
  });

  describe("アプリの中のリンク", () => {
    it("別の画面へのリンクを押すと、ページを読み込み直さずに、履歴を積んで移る", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds");
      window.localStorage.setItem("aims:local-user-id", "user-1");
      const pushState = vi.spyOn(window.history, "pushState");
      const replaceState = vi.spyOn(window.history, "replaceState");
      const user = userEvent.setup();
      render(
        <RootClientEntry>
          <AppLink href="/teams">チーム</AppLink>
        </RootClientEntry>,
      );

      // When
      await user.click(screen.getByRole("link", { name: "チーム" }));

      // Then
      expect(pushState).toHaveBeenCalledExactlyOnceWith(null, "", "/teams");
      expect(replaceState).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe("/teams");
    });

    it("読み込みの後に、制御するService Workerが新しい版へ替わると、リンクで移り先のページ全体を読み込む", async () => {
      // Given: 制御された文書で、制御するService Workerが替わる。
      window.history.replaceState(null, "", "/rounds");
      window.localStorage.setItem("aims:local-user-id", "user-1");
      const listeners: Array<() => void> = [];
      vi.stubGlobal("navigator", {
        ...navigator,
        serviceWorker: {
          controller: {},
          register: vi.fn(async () => ({ update: vi.fn(async () => {}) })),
          addEventListener: (_type: string, listener: () => void) => {
            listeners.push(listener);
          },
        },
      });
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign });
      const pushState = vi.spyOn(window.history, "pushState");
      const user = userEvent.setup();
      render(
        <RootClientEntry>
          <AppLink href="/teams">チーム</AppLink>
        </RootClientEntry>,
      );
      act(() => {
        for (const listener of listeners) listener();
      });

      // When
      await user.click(screen.getByRole("link", { name: "チーム" }));

      // Then: 記録の保存を待ってから、ページ全体を読み込む。
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/teams"));
      expect(pushState).not.toHaveBeenCalled();
    });
  });

  describe("保存の形式が新しい版に替わったとき", () => {
    it("別のタブで保存の形を上げる版が開くと、更新を確かめ、制御するService Workerが替わったときに読み込み直す", async () => {
      // Given: 記録を始めた文書(制御されていない)と、Service Workerの登録。
      globalThis.indexedDB = new IDBFactory();
      window.localStorage.setItem("aims:local-user-id", "user-1");
      const listeners: Array<() => void> = [];
      const update = vi.fn(async () => {});
      vi.stubGlobal("navigator", {
        ...navigator,
        serviceWorker: {
          controller: null,
          register: vi.fn(async () => ({ update })),
          addEventListener: (_type: string, listener: () => void) => {
            listeners.push(listener);
          },
        },
      });
      const reload = vi.fn();
      vi.stubGlobal("location", { ...window.location, reload });
      render(
        <RootClientEntry>
          <p>子要素</p>
        </RootClientEntry>,
      );
      const current = await vi.waitFor(async () => {
        const database = (await indexedDB.databases()).find(
          (db) => db.name === "aims-sync",
        );
        expect(database?.version).toBeDefined();
        return database?.version ?? 0;
      });

      // When: 別のタブが、保存の形を上げる版で開く。
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("aims-sync", current + 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
      });

      // Then: 新しい版を確かめ、制御が替わると読み込み直す。
      await vi.waitFor(() => expect(update).toHaveBeenCalled());
      expect(reload).not.toHaveBeenCalled();
      act(() => {
        for (const listener of listeners) listener();
      });
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
      globalThis.indexedDB = new IDBFactory();
    });
  });
});
