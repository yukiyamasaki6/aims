import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { Notice } from "../domain/notice";
import { createBrowserClosedNoticeStore } from "../infrastructure/browser-closed-notice-store";
import { NoticeBanner } from "./notice-banner";

const t = translatorFor("notice");

const notice = (publishedAt: string, fields: Partial<Notice> = {}): Notice => ({
  publishedAt,
  importance: "normal",
  persistence: "permanent",
  body: `本文${publishedAt}`,
  ...fields,
});
const A = "2026-12-01T09:00:00+09:00";
const B = "2026-12-02T09:00:00+09:00";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

// 閉じた状態の保存は実物(jsdomのlocalStorage)を使う。再度呼ぶと、アプリを開き直したことになる。
function shown(notices: Notice[]) {
  return render(
    <IntlTestProvider>
      <NoticeBanner
        notices={notices}
        closedStore={createBrowserClosedNoticeStore()}
      >
        <p>画面の内容</p>
      </NoticeBanner>
    </IntlTestProvider>,
  );
}

const banner = () => screen.queryByRole("region", { name: t("bannerLabel") });
const bodyText = () => banner()?.textContent ?? "";
const close = () => fireEvent.click(screen.getByRole("button"));

describe("NoticeBanner", () => {
  describe("表示", () => {
    it("お知らせの日時を日本時間で、本文を画面の内容とともに表示する", () => {
      // Given
      const notices = [notice(A, { body: "再開しました。" })];

      // When
      shown(notices);

      // Then
      expect(bodyText()).toContain("再開しました。");
      expect(
        screen.getByText(t("normalHeading", { publishedAt: "12月1日 09:00" })),
      ).toBeTruthy();
      expect(screen.getByText("画面の内容")).toBeTruthy();
    });

    it("お知らせが無ければ、帯を出さず画面の内容を表示する", () => {
      // Given
      // When
      shown([]);

      // Then
      expect(banner()).toBeNull();
      expect(screen.getByText("画面の内容")).toBeTruthy();
    });

    it("本文はHTMLとして解釈せず、改行を保って文字で表示し、キーボードでフォーカスできる", () => {
      // Given
      const body = "1行目\n<b>太字</b><img src=x>";

      // When
      shown([notice(A, { body })]);

      // Then
      const section = banner() as HTMLElement;
      const bodyElement = within(section).getByText(
        (_, element) => element?.textContent === body,
        { selector: "p" },
      );
      expect(section.querySelector("b, img")).toBeNull();
      // スクロールする本文は、キーボードで操作できる。
      bodyElement.focus();
      expect(bodyElement).toHaveFocus();
    });

    it.each([
      {
        importance: "important",
        persistence: "permanent",
        role: "alert",
        label: "重要",
      },
      {
        importance: "important",
        persistence: "temporary",
        role: "alert",
        label: "重要",
      },
      {
        importance: "normal",
        persistence: "permanent",
        role: "status",
        label: "お知らせ",
      },
      {
        importance: "normal",
        persistence: "temporary",
        role: "status",
        label: "お知らせ",
      },
    ] as const)(
      "$importanceで$persistenceのお知らせは、$roleと「$label」で表示し、閉じるはroleの外に置く",
      ({ importance, persistence, role, label }) => {
        // Given
        const notices = [notice(A, { importance, persistence })];

        // When
        shown(notices);

        // Then
        const live = screen.getByRole(role);
        expect(live.textContent).toContain(`${label}(`);
        expect(live.contains(screen.getByRole("button"))).toBe(false);
      },
    );

    it("最初の描画(サーバーでの事前描画)では、閉じた一時のお知らせを一瞬も出さず、画面の内容は出す", () => {
      // Given
      window.localStorage.setItem("aims:closed-notices", JSON.stringify([A]));
      const notices = [notice(A, { persistence: "temporary" })];

      // When
      const html = renderToString(
        <IntlTestProvider>
          <NoticeBanner
            notices={notices}
            closedStore={createBrowserClosedNoticeStore()}
          >
            <p>画面の内容</p>
          </NoticeBanner>
        </IntlTestProvider>,
      );

      // Then
      expect(html).not.toContain(`本文${A}`);
      expect(html).toContain("画面の内容");
    });
  });

  describe("閉じる", () => {
    it("閉じるたびに次のお知らせを表示し、全て閉じると帯が消えて画面の内容は残る", () => {
      // Given
      shown([notice(A), notice(B, { importance: "important" })]);

      // When
      const first = bodyText();
      close();
      const second = bodyText();
      close();

      // Then
      expect(first).toContain(`本文${B}`);
      expect(second).toContain(`本文${A}`);
      expect(banner()).toBeNull();
      expect(screen.getByText("画面の内容")).toBeTruthy();
    });

    it("一時のお知らせは、閉じると開き直しても出ず、同じ日時の訂正でも出ず、別の日時なら出る", () => {
      // Given
      const first = shown([notice(A, { persistence: "temporary" })]);
      close();
      first.unmount();

      // When
      shown([
        notice(A, { persistence: "temporary", body: "訂正" }),
        notice(B, { persistence: "temporary" }),
      ]);

      // Then
      expect(bodyText()).toContain(`本文${B}`);
      expect(screen.queryByText("訂正")).toBeNull();
    });

    it("恒久のお知らせは、同じ利用では開き直しても出ず、新しい利用では再び出て、端末の保存には書かない", () => {
      // Given
      const first = shown([notice(A)]);
      close();
      const closed = banner();
      first.unmount();

      // When
      const sameUse = shown([notice(A)]);
      const reopened = banner();
      sameUse.unmount();
      window.sessionStorage.clear();
      shown([notice(A)]);

      // Then
      expect(closed).toBeNull();
      expect(reopened).toBeNull();
      expect(bodyText()).toContain(`本文${A}`);
      expect(createBrowserClosedNoticeStore().read().temporary.size).toBe(0);
    });

    it.each(["temporary", "permanent"] as const)(
      "保存が使えなくても%sのお知らせを閉じられ、開き直すと再び出る",
      (persistence) => {
        // Given
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
          throw new Error("denied");
        });
        const first = shown([notice(A, { persistence })]);

        // When
        close();
        const closed = banner();
        first.unmount();
        shown([notice(A, { persistence })]);

        // Then
        expect(closed).toBeNull();
        expect(bodyText()).toContain(`本文${A}`);
      },
    );
  });
});
