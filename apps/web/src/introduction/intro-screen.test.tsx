import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { IntroScreen } from "./intro-screen";

describe("IntroScreen", () => {
  it("オフラインの項目を除く各項目は、閉じた詳細を持ち、その要約の名前に項目の見出しを含む", () => {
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
      const details = card.querySelector("details") as HTMLDetailsElement;
      expect(details, title).not.toHaveAttribute("open");
      const summary = details.querySelector("summary") as HTMLElement;
      expect(summary, title).toHaveAccessibleName(
        expect.stringContaining(title),
      );
      for (const line of details.querySelectorAll("ul > li")) {
        expect(line, title).not.toBeVisible();
      }
    }
  });

  it("各項目の図は装飾として支援技術から隠す", () => {
    // Given

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const cards = screen.getAllByRole("article");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const figures = card.querySelectorAll("svg");
      expect(figures.length).toBeGreaterThan(0);
      for (const figure of figures) {
        expect(figure).toHaveAttribute("aria-hidden", "true");
      }
    }
  });
});
