import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SUPPORT_EMAIL } from "./contact-test-helpers";
import { ContactFooterLink } from "./index";

describe("ContactFooterLink", () => {
  it("描画すると、名前が「お問い合わせ」で、hrefが件名・本文を持たない宛先だけのmailtoのリンクになる", () => {
    // Given
    // When
    render(<ContactFooterLink />, { wrapper: IntlTestProvider });

    // Then
    const link = screen.getByRole("link", {
      name: translatorFor("contact")("footerLink"),
    });
    expect(link).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
  });
});
