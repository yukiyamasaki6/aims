import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { createStorage } from "@/storage";
import { openBeforeHydration } from "@/ui/before-hydration-test-helpers";
import { noticeMarkScriptOf, noticeMarkStyleOf } from ".";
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

// 閉じた状態の保存は実物(jsdomのlocalStorage)を使う。
function bannerOf(notices: Notice[]) {
  return (
    <IntlTestProvider>
      <NoticeBanner
        notices={notices}
        closedStore={createClosedNoticeStore(createStorage())}
      >
        <p>画面の内容</p>
      </NoticeBanner>
    </IntlTestProvider>
  );
}

// 再度呼ぶと、アプリを開き直したことになる。
const shown = (notices: Notice[]) => render(bannerOf(notices));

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
      "$importanceのお知らせは、$roleで表示する",
      ({ importance, role }) => {
        // Given
        const notices = [notice(A, { importance })];

        // When
        shown(notices);

        // Then
        expect(screen.getByRole(role)).toBeInTheDocument();
      },
    );
  });

  describe("水和の前の表示", () => {
    // 閉じた状態の保存がある端末で、スクリプトが動いた後の、サーバーの描画の結果を開く。
    function openPage(notices: Notice[]) {
      return openBeforeHydration({
        script: noticeMarkScriptOf(notices),
        style: noticeMarkStyleOf(notices),
        screen: bannerOf(notices),
      });
    }
    // 名前(お知らせの本文)のうち、見えているもの。
    const visibleOf = (names: string[]) =>
      names.filter((name) =>
        screen.queryAllByText(name).some((element) => isVisible(element)),
      );
    const isVisible = (element: HTMLElement) => {
      for (let at: HTMLElement | null = element; at; at = at.parentElement)
        if (getComputedStyle(at).display === "none") return false;
      return true;
    };

    it("重要度・日時・恒久性の違うお知らせの一部を閉じていると、見えるのは、水和の後に出るものと同じ1件だけである", () => {
      // Given
      const important = { importance: "important" } as const;
      const temporary = { persistence: "temporary" } as const;
      const notices = [
        notice("2026-12-03T09:00:00+09:00", { body: "通常・新" }),
        notice("2026-12-02T09:00:00+09:00", { ...important, body: "重要・新" }),
        notice("2026-12-04T09:00:00+09:00", {
          ...temporary,
          body: "通常・一時",
        }),
        notice(A, { ...important, ...temporary, body: "重要・旧" }),
      ];
      const names = notices.map(({ body }) => body);
      // 重要な2件を、画面の操作で閉じる(恒久と一時の両方の保存を使う)。
      const first = shown(notices);
      close();
      close();
      first.unmount();

      // When
      const page = openPage(notices);
      const before = visibleOf(names);
      page.close();
      shown(notices);
      const after = visibleOf(names);

      // Then
      expect(before).toEqual(["通常・一時"]);
      expect(after).toEqual(before);
    });

    it.each([
      ["保存が壊れていれば、空の保存として選ぶ", "{", [`本文${B}`]],
      ["全て閉じていれば、1件も見せない", JSON.stringify([A, B]), []],
    ])("%s", (_name, stored, expected) => {
      // Given
      localStorage.setItem("aims:closed-notices", stored);
      const notices = [
        notice(A, { persistence: "temporary" }),
        notice(B, { persistence: "temporary" }),
      ];

      // When
      const page = openPage(notices);

      // Then
      expect(visibleOf([`本文${A}`, `本文${B}`])).toEqual(expected);
      expect(screen.getByText("画面の内容")).toBeVisible();
      page.close();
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
