import "fake-indexeddb/auto";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserIdentityStore } from "@/features/auth/infrastructure/browser-identity-store";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { RootClientEntry } from "./root-client-entry";

// 再読み込みを担う別の入口は別のテストで確かめるため、何も描かない代役に差し替える。
vi.mock("@/features/offline-pwa/ui/sw-update-activator", () => ({
  SwUpdateActivator: () => null,
}));

// 同梱のお知らせは、入口が読む実データのため、テストでは1件に差し替える。
vi.mock("@/content/notice/notices", () => ({
  notices: [
    {
      publishedAt: "2026-12-01T09:00:00+09:00",
      importance: "important",
      persistence: "permanent",
      body: "停止中です。",
    },
  ],
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
});

describe("RootClientEntry", () => {
  describe("組み立て", () => {
    it("事前描画(サーバー側の描画)で生成しても、ブラウザの購読や大域の名前に触れず、投げない", () => {
      // Given
      const addWindow = vi.spyOn(window, "addEventListener");
      const addDocument = vi.spyOn(document, "addEventListener");
      const pushState = vi.spyOn(window.history, "pushState");
      const replaceState = vi.spyOn(window.history, "replaceState");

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
        if (userId) createBrowserIdentityStore().write(userId);
        // 認証の購読はSupabaseのクライアントを実物で作るため、接続先のダミー値を置く。
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
        // お知らせはビルドに同梱されているため、全ての通信が失敗しても出る。
        vi.stubGlobal(
          "fetch",
          vi.fn(async (): Promise<Response> => {
            throw new TypeError("Failed to fetch");
          }),
        );
        // jsdomには、画面の幅の問い合わせが無い。
        vi.stubGlobal("matchMedia", () => ({
          matches: false,
          addEventListener: () => {},
          removeEventListener: () => {},
        }));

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
});
