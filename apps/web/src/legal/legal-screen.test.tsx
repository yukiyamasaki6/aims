import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { privacyVersionPath, TERMS_PATH, termsVersionPath } from "@/routes";
import { LegalScreen } from ".";

const legalText = translatorFor("legal");

const MARKDOWN = "# 文書の見出し\n\n施行日：2026年1月1日\n\n本文の段落。";

// 版の施行日の、画面での表し方。
function dateOf(year: string, month: string, day: string) {
  return legalText("versionDate", { year, month, day });
}

type View = Parameters<typeof LegalScreen>[0]["view"];

function renderScreen(kind: "terms" | "privacy", view: View) {
  render(<LegalScreen kind={kind} view={view} markdown={MARKDOWN} />, {
    wrapper: IntlTestProvider,
  });
}

describe("LegalScreen", () => {
  it("知らせが無く改定履歴が空(版が1つ)のとき、本文だけを表示し、知らせと改定履歴を表示しない", () => {
    // Given
    // When
    renderScreen("terms", { version: "2025-01-01", notice: null, history: [] });

    // Then
    expect(
      screen.getByRole("heading", { level: 1, name: "文書の見出し" }),
    ).toBeInTheDocument();
    expect(screen.getByText("施行日：2026年1月1日")).toBeInTheDocument();
    expect(screen.getByText("本文の段落。")).toBeInTheDocument();
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(
      screen.queryByRole("heading", { name: legalText("historyTitle") }),
    ).toBeNull();
  });

  describe("版の知らせ", () => {
    it.each<[string, View["notice"], string, string, string]>([
      [
        "改定版の適用",
        { kind: "revision", version: "2027-04-01" },
        legalText("noticeRevision", { date: dateOf("2027", "4", "1") }),
        legalText("noticeRevisionLink"),
        termsVersionPath("2027-04-01"),
      ],
      [
        "未施行の版",
        { kind: "upcoming", version: "2027-04-01" },
        legalText("noticeUpcoming", { date: dateOf("2027", "4", "1") }),
        legalText("noticeCurrentLink"),
        TERMS_PATH,
      ],
      [
        "過去の版",
        { kind: "past" },
        legalText("noticePast"),
        legalText("noticeCurrentLink"),
        TERMS_PATH,
      ],
    ])(
      "%sの知らせは、施行日と本文の間に、文と、行き先へのリンクを表示する",
      (_name, notice, text, linkName, href) => {
        // Given
        // When
        renderScreen("terms", { version: "2026-01-01", notice, history: [] });

        // Then
        const noticeText = screen.getByText(text);
        expect(
          screen
            .getByText("施行日：2026年1月1日")
            .compareDocumentPosition(noticeText),
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(
          noticeText.compareDocumentPosition(screen.getByText("本文の段落。")),
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        const link = screen.getByRole("link", { name: linkName });
        expect(link).toHaveAttribute("href", href);
        expect(link).not.toHaveAttribute("target");
      },
    );
  });

  describe("改定履歴", () => {
    it("全ての版の施行日を渡した順に、その版へのリンクで並べ、現行版と未施行の版に印を添える", () => {
      // Given
      // When
      renderScreen("privacy", {
        version: "2026-01-01",
        notice: null,
        history: [
          { version: "2027-04-01", status: "upcoming" },
          { version: "2026-01-01", status: "current" },
          { version: "2025-01-01", status: "past" },
        ],
      });

      // Then
      const section = screen
        .getByRole("heading", { name: legalText("historyTitle") })
        .closest("section") as HTMLElement;
      const items = within(section).getAllByRole("listitem");
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent(dateOf("2027", "4", "1"));
      expect(items[0]).toHaveTextContent(legalText("historyUpcoming"));
      expect(items[1]).toHaveTextContent(dateOf("2026", "1", "1"));
      expect(items[1]).toHaveTextContent(legalText("historyCurrent"));
      expect(items[2]).toHaveTextContent(dateOf("2025", "1", "1"));
      expect(items[2]).not.toHaveTextContent(legalText("historyUpcoming"));
      expect(items[2]).not.toHaveTextContent(legalText("historyCurrent"));
      expect(
        items.map((item) =>
          within(item).getByRole("link").getAttribute("href"),
        ),
      ).toEqual([
        privacyVersionPath("2027-04-01"),
        privacyVersionPath("2026-01-01"),
        privacyVersionPath("2025-01-01"),
      ]);
      for (const link of within(section).getAllByRole("link"))
        expect(link).not.toHaveAttribute("target");
    });
  });
});
