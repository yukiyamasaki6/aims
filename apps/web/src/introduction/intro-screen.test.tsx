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
    expect(cards).toHaveLength(5);
    cards.forEach((card, index) => {
      const scope = within(card);
      expect(
        scope.getByText(["01", "02", "03", "04", "05"][index]),
      ).toBeInTheDocument();
      expect(
        scope.getByRole("heading", { level: 2 }),
      ).not.toBeEmptyDOMElement();
      expect(card.querySelectorAll("p").length).toBeGreaterThan(1);
    });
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
