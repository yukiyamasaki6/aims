import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SettingsBackButton } from "./settings-back-button";

const authText = translatorFor("auth");

describe("SettingsBackButton", () => {
  it("押すと、onBackを呼ぶ", async () => {
    // Given
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(<SettingsBackButton disabled={false} onBack={onBack} />, {
      wrapper: IntlTestProvider,
    });

    // When
    await user.click(screen.getByRole("button", { name: authText("back") }));

    // Then
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("disabledのときは押せず、onBackを呼ばない", async () => {
    // Given
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(<SettingsBackButton disabled onBack={onBack} />, {
      wrapper: IntlTestProvider,
    });
    const button = screen.getByRole("button", { name: authText("back") });

    // When
    await user.click(button);

    // Then
    expect(button).toBeDisabled();
    expect(onBack).not.toHaveBeenCalled();
  });
});
