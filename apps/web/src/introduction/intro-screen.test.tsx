import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SIGN_IN_PATH } from "@/routes";
import { IntroScreen } from "./intro-screen";

describe("IntroScreen", () => {
  it("紹介画面の各項目は、順に2桁の番号(01から)が付き、番号に対応する見出しと本文を持つ", () => {
    // Given

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const cards = screen.getAllByRole("article");
    expect(cards.length).toBeGreaterThan(0);
    expect(cards).toHaveLength(8);
    cards.forEach((card, index) => {
      const scope = within(card);
      expect(
        scope.getByText(
          ["01", "02", "03", "04", "05", "06", "07", "08"][index],
        ),
      ).toBeInTheDocument();
      expect(
        scope.getByRole("heading", { level: 2 }),
      ).not.toBeEmptyDOMElement();
      expect(card.querySelectorAll("p").length).toBeGreaterThan(1);
    });
  });

  it("紹介画面の各項目は、番号・見出し・本文を閉じた詳細の外に表示し、図は装飾である", () => {
    // Given

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const cards = screen.getAllByRole("article");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const heading = within(card).getByRole("heading", { level: 2 });
      const title = heading.textContent;
      for (const element of [heading, ...card.querySelectorAll("p")]) {
        expect(element.closest("details"), title).toBeNull();
        expect(element, title).toBeVisible();
      }
      const figures = card.querySelectorAll("svg");
      expect(figures.length, title).toBeGreaterThan(0);
      for (const figure of figures) {
        expect(figure, title).toHaveAttribute("aria-hidden", "true");
      }
    }
  });

  it("オフラインの項目を除く各項目は、見出しを名前に含む閉じた詳細に箇条書きを持つ", () => {
    // Given
    const t = translatorFor("introduction");

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const offline = screen.getByRole("heading", { name: t("offlineTitle") });
    const cards = screen
      .getAllByRole("article")
      .filter((card) => !card.contains(offline));
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const title = within(card).getByRole("heading", { level: 2 }).textContent;
      expect(card.querySelectorAll("details"), title).toHaveLength(1);
      const details = card.querySelector("details") as HTMLDetailsElement;
      expect(details, title).not.toHaveAttribute("open");
      const summary = details.firstElementChild as HTMLElement;
      expect(summary.tagName, title).toBe("SUMMARY");
      expect(summary, title).toHaveTextContent(t("introCardDetails"));
      expect(summary, title).toHaveAccessibleName(
        expect.stringContaining(t("introCardDetails")),
      );
      expect(summary, title).toHaveAccessibleName(
        expect.stringContaining(title),
      );
      const lines = details.querySelectorAll("ul > li");
      expect(lines.length, title).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line, title).not.toBeEmptyDOMElement();
        expect(line, title).not.toBeVisible();
      }
    }
  });

  it("オフラインの項目は、詳細を持たない", () => {
    // Given
    const t = translatorFor("introduction");

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const heading = screen.getByRole("heading", { name: t("offlineTitle") });
    const card = heading.closest("article") as HTMLElement;
    expect(card.querySelector("details, summary, ul")).toBeNull();
  });

  it("サインインの状態を渡さずに、本文の中にキャッチの見出しと、サインインの画面へ移る「記録を始める」を先頭と末尾に出す", () => {
    // Given
    const t = translatorFor("introduction");

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const main = screen.getByRole("main");
    expect(
      within(main).getByRole("heading", { level: 1, name: t("catch") }),
    ).toBeInTheDocument();
    const starts = within(main).getAllByRole("link", {
      name: t("startButton"),
    });
    expect(starts.map((link) => link.getAttribute("href"))).toEqual([
      SIGN_IN_PATH,
      SIGN_IN_PATH,
    ]);
  });
});
