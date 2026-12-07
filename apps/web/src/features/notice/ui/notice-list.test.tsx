import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { Notice } from "../domain/notice";
import { NoticeList } from "./notice-list";

const t = translatorFor("notice");

const notice = (publishedAt: string, fields: Partial<Notice> = {}): Notice => ({
  publishedAt,
  importance: "normal",
  persistence: "permanent",
  body: `本文${publishedAt}`,
  ...fields,
});

function list(notices: Notice[]) {
  return render(
    <IntlTestProvider>
      <NoticeList notices={notices} />
    </IntlTestProvider>,
  );
}

describe("NoticeList", () => {
  it("全件を、重要度でまとめず発行日時(表記が違っても時刻)の新しい順に、重要度・日時・本文を文字で並べる", () => {
    // Given
    const html = "<b>太字</b>";
    const notices = [
      notice("2026-12-01T09:00:00+09:00", {
        importance: "important",
        body: html,
      }),
      notice("2026-12-03T09:00:00+09:00"),
      // 日本時間の12月2日09:00。辞書順では12月1日の表記より前に来る。
      notice("2026-12-02T00:00:00Z"),
    ];

    // When
    list(notices);

    // Then
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      `${t("normalHeading", { publishedAt: "12月3日 09:00" })}本文2026-12-03T09:00:00+09:00`,
      `${t("normalHeading", { publishedAt: "12月2日 09:00" })}本文2026-12-02T00:00:00Z`,
      `${t("importantHeading", { publishedAt: "12月1日 09:00" })}${html}`,
    ]);
    expect(items[2]?.querySelector("b")).toBeNull();
  });

  it("お知らせが無いときは、無いことを示す", () => {
    // Given
    // When
    list([]);

    // Then
    expect(screen.getByText(t("empty"))).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});
