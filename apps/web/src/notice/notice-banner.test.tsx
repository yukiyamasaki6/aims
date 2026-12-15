import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { createStorage } from "@/storage";
import { createClosedNoticeStore } from "./closed-notice-store";
import type { Notice } from "./notice";
import { NoticeBanner } from "./notice-banner";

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
  window.localStorage.clear();
  window.sessionStorage.clear();
});

// 閉じた状態の保存は実物(jsdomのlocalStorage)を使う。再度呼ぶと、アプリを開き直したことになる。
function shown(notices: Notice[]) {
  return render(
    <IntlTestProvider>
      <NoticeBanner
        notices={notices}
        closedStore={createClosedNoticeStore(createStorage())}
      >
        <p>画面の内容</p>
      </NoticeBanner>
    </IntlTestProvider>,
  );
}

// 重要度・日時・本文を囲む、読み上げの対象の要素(重要はalert、通常はstatus)。
const banner = () =>
  screen.queryByRole("status") ?? screen.queryByRole("alert");
const bodyText = () => banner()?.textContent ?? "";
const close = () => fireEvent.click(screen.getByRole("button"));

describe("NoticeBanner", () => {
  describe("表示", () => {
    it("お知らせの本文を、画面の内容とともに表示する", () => {
      // Given
      const notices = [notice(A, { body: "再開しました。" })];

      // When
      shown(notices);

      // Then
      expect(bodyText()).toContain("再開しました。");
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

    it.each([
      { importance: "important", role: "alert" },
      { importance: "normal", role: "status" },
    ] as const)(
      "$importanceのお知らせは、$roleで表示し、閉じるはroleの外に置く",
      ({ importance, role }) => {
        // Given
        const notices = [notice(A, { importance })];

        // When
        shown(notices);

        // Then
        const live = screen.getByRole(role);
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
            closedStore={createClosedNoticeStore(createStorage())}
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

  describe("出すお知らせの選び方", () => {
    it("重要が先、同じ重要度は発行日時(表記が違っても時刻)の新しい順、同時刻は記述順に1件ずつ出し、閉じると次を出し、全て閉じると何も出さない", () => {
      // Given
      // 文字列の辞書順では逆になる表記の組(i1とi2)と、同じ時刻の別表記(n2とn3)を含む。
      const important = { importance: "important" } as const;
      const notices = [
        notice("2026-12-03T00:00:00Z", { body: "n2" }),
        notice("2026-12-02T09:00:00+09:00", { ...important, body: "i1" }),
        notice("2026-12-05T00:00:00Z", { body: "n1" }),
        notice("2026-12-02T00:30:00Z", { ...important, body: "i2" }),
        notice("2026-12-03T09:00:00+09:00", { body: "n3" }),
      ];
      shown(notices);

      // When
      const names = ["i1", "i2", "n1", "n2", "n3"];
      const order: (string | undefined)[] = [];
      while (banner() !== null) {
        order.push(names.find((name) => screen.queryByText(name) !== null));
        close();
      }

      // Then
      expect(order).toEqual(["i2", "i1", "n1", "n2", "n3"]);
    });

    it.each([
      ["一時", { temporary: [A, B], permanent: [] }, "temporary", "permanent"],
      ["恒久", { temporary: [], permanent: [A, B] }, "permanent", "temporary"],
    ] as const)(
      "%sのお知らせは、その恒久性に合う方の保存で閉じていれば出さず、もう一方の保存では閉じたことにしない",
      (_name, saved, closedKind, otherKind) => {
        // Given
        window.localStorage.setItem(
          "aims:closed-notices",
          JSON.stringify(saved.temporary),
        );
        window.sessionStorage.setItem(
          "aims:closed-notices",
          JSON.stringify(saved.permanent),
        );
        const notices = [
          notice(B, { persistence: closedKind, body: "閉じた種類" }),
          notice(A, { persistence: otherKind, body: "もう一方の種類" }),
        ];

        // When
        shown(notices);

        // Then
        expect(bodyText()).toContain("もう一方の種類");
      },
    );
  });

  describe("閉じる", () => {
    it("最後のお知らせを閉じても、画面の内容を作り直さない", () => {
      // Given
      shown([notice(A)]);
      const content = screen.getByText("画面の内容");

      // When
      close();

      // Then
      expect(banner()).toBeNull();
      expect(screen.getByText("画面の内容")).toBe(content);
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

    it("恒久のお知らせは、同じ利用では開き直しても出ず、新しい利用では再び出る", () => {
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
    });
  });
});
