import "fake-indexeddb/auto";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserIdentityStore } from "@/features/auth/infrastructure/browser-identity-store";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { NOTICE_PATH } from "@/routes";
import { RootClientEntry } from "./root-client-entry";

// 画面のパッケージの遷移の部品は外部の境界のため、pushとreplaceを持つ1つの偽の部品に差し替える。
const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => nav.router }));

// 再読み込みを担う別の入口は別のテストで確かめるため、何も描かない代役に差し替える。
vi.mock("@/features/offline-pwa/ui/sw-update-activator", () => ({
  SwUpdateActivator: () => null,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("RootClientEntry", () => {
  describe("組み立て", () => {
    it("事前描画(サーバー側の描画)で生成しても、ブラウザの購読や大域の名前に触れず、投げない", () => {
      // Given
      const addWindow = vi.spyOn(window, "addEventListener");
      const addDocument = vi.spyOn(document, "addEventListener");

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
      expect(nav.router.push).not.toHaveBeenCalled();
      expect(nav.router.replace).not.toHaveBeenCalled();
    });
  });

  describe("告知", () => {
    it.each([
      { device: "利用者の記録の無い端末", userId: null },
      { device: "利用者を記録した端末", userId: "user-1" },
    ])(
      "$deviceで、認証とDBへ通信できなくても、告知の文書を読んで画面の内容とともに表示する",
      async ({ userId }) => {
        // Given
        if (userId) createBrowserIdentityStore().write(userId);
        // 告知の配信元だけが応答し、認証とDBへの通信は失敗する。
        const fetch = vi.fn(async (input: RequestInfo | URL) => {
          if (input !== NOTICE_PATH) throw new TypeError("Failed to fetch");
          return new Response(
            JSON.stringify({
              notice: {
                body: "停止中です。",
                publishedAt: "2026-12-01T09:00:00+09:00",
              },
            }),
          );
        });
        vi.stubGlobal("fetch", fetch);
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
        const banner = await screen.findByRole("region", {
          name: translatorFor("notice")("bannerLabel"),
        });

        // Then
        expect(banner.textContent).toContain("停止中です。");
        expect(screen.getByText("子要素")).toBeTruthy();
      },
    );
  });
});
