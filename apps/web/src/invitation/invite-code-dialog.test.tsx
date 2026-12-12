import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { InviteCodeDialog } from "./invite-code-dialog";

const t = translatorFor("invitation");

// 照会や名前の読み取りの接続を渡さずに描く(このダイアログは、入力を呼び出し側へ渡すだけである)。
function show() {
  const onSubmit = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <InviteCodeDialog
      open
      onOpenChange={onOpenChange}
      title="参加の見出し"
      onSubmit={onSubmit}
    />,
    { wrapper: IntlTestProvider },
  );
  return { onSubmit, onOpenChange };
}

const input = () => screen.getByRole("textbox", { name: t("codeLabel") });
const next = () => screen.getByRole("button", { name: t("next") });

describe("InviteCodeDialog", () => {
  it.each([
    ["ハイフン、小文字、O・I・L", "abcd-oil1-2345", "ABCD01112345"],
    ["空白だけ", "   ", "   "],
    ["ハイフンだけ", "---", ""],
  ])(
    "%sの入力を送ると、閉じて、正規化したコードを渡す",
    async (_name, typed, code) => {
      // Given
      const user = userEvent.setup();
      const dialog = show();
      await user.type(input(), typed);

      // When
      await user.click(next());

      // Then
      expect(dialog.onSubmit).toHaveBeenCalledExactlyOnceWith(code);
      expect(dialog.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    },
  );

  it("空のまま送ると、渡さず、閉じず、入力を求める", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show();

    // When
    await user.click(next());

    // Then
    expect(dialog.onSubmit).not.toHaveBeenCalled();
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
    expect(input()).toHaveAttribute("aria-invalid", "true");
    expect(input()).toHaveAccessibleDescription(t("codeRequired"));
  });

  it("Escは、コードを渡さずに閉じる", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show();
    await user.type(input(), "0123456789AB");

    // When
    await user.keyboard("{Escape}");

    // Then
    expect(dialog.onSubmit).not.toHaveBeenCalled();
    expect(dialog.onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });
});
