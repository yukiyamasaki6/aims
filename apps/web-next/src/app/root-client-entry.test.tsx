import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { AppLink } from "@/shell";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RootClientEntry } from "./root-client-entry";

// 入口のテスト。SDK(@supabase/ssr)の接続だけを差し替え、土台と能力の生成、提供、画面は実物を通す。
const supabase = vi.hoisted(() => ({
  createBrowserClient: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: supabase.createBrowserClient,
}));

// 同梱のお知らせは、入口が読む実データのため、テストでは1件に差し替える。
vi.mock("@/content", async (importOriginal) => ({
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
  supabase.createBrowserClient.mockImplementation(() => ({
    auth: {
      getSession: supabase.getSession,
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  }));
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
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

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
      expect(supabase.createBrowserClient).not.toHaveBeenCalled();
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
          <IntlTestProvider>
            <RootClientEntry>
              <p>子要素</p>
            </RootClientEntry>
          </IntlTestProvider>,
        );
        const body = await screen.findByText("停止中です。");

        // Then
        expect(body).toBeTruthy();
        expect(screen.getByText("子要素")).toBeTruthy();
      },
    );
  });

  describe("アプリの中のリンク", () => {
    it("別の画面へのリンクを押すと、ページを読み込み直さずに、履歴を積んで移る", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds");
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

    it("同じ画面でクエリだけが違うリンクを押すと、履歴を置き換えて移る", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds/history");
      const pushState = vi.spyOn(window.history, "pushState");
      const replaceState = vi.spyOn(window.history, "replaceState");
      const user = userEvent.setup();
      render(
        <RootClientEntry>
          <AppLink href="/rounds/history?return=1">履歴</AppLink>
        </RootClientEntry>,
      );

      // When
      await user.click(screen.getByRole("link", { name: "履歴" }));

      // Then
      expect(replaceState).toHaveBeenCalledExactlyOnceWith(
        null,
        "",
        "/rounds/history?return=1",
      );
      expect(pushState).not.toHaveBeenCalled();
    });
  });
});
