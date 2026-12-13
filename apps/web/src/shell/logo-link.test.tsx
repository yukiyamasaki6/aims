import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { HOME_PATH } from "@/routes";
import { LogoLink } from "./logo-link";

describe("LogoLink", () => {
  it("ロゴの画像を、紹介画面へのリンクとして出す", () => {
    // Given
    const sharedText = translatorFor("shared");

    // When
    render(<LogoLink />, { wrapper: IntlTestProvider });

    // Then
    const link = screen.getByRole("link", { name: sharedText("logoAlt") });
    expect(link).toHaveAttribute("href", HOME_PATH);
  });
});
