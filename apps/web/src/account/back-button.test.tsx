import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { BackButton } from "./back-button";

const authText = translatorFor("auth");

describe("BackButton", () => {
  it("押すと、onBackを呼ぶ", async () => {
    // Given
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(<BackButton onBack={onBack} />, {
      wrapper: IntlTestProvider,
    });

    // When
    await user.click(screen.getByRole("button", { name: authText("back") }));

    // Then
    expect(onBack).toHaveBeenCalledOnce();
  });
});
