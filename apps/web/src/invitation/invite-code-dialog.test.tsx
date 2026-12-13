import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createFakeBrowserInvitation } from "./browser-invitation-test-helpers";
import { InvitationProvider } from "./invitation-context";
import { InviteCodeDialog } from "./invite-code-dialog";

const t = translatorFor("invitation");

// 照会や名前の読み取りの接続を渡さずに描く(このダイアログは、入力したコードで参加の画面へ進むだけである)。
function show() {
  const onOpenChange = vi.fn();
  const { invitation, navigation } = createFakeBrowserInvitation();
  render(
    <InvitationProvider invitation={invitation} navigation={navigation}>
      <InviteCodeDialog
        open
        onOpenChange={onOpenChange}
        title="参加の見出し"
        pathOf={(code) => `/join?invite=${code}`}
      />
    </InvitationProvider>,
    { wrapper: IntlTestProvider },
  );
  return { navigation, onOpenChange };
}

const input = () => screen.getByRole("textbox", { name: t("codeLabel") });
const next = () => screen.getByRole("button", { name: t("next") });

describe("InviteCodeDialog", () => {
  it.each([
    ["ハイフン、小文字、O・I・L", "abcd-oil1-2345"],
    ["空白だけ", "   "],
  ])(
    "%sの入力を送ると、入力のまま(正規化は参加の画面が行う)のコードの参加の画面へ進む",
    async (_name, typed) => {
      // Given
      const user = userEvent.setup();
      const dialog = show();
      await user.type(input(), typed);

      // When
      await user.click(next());

      // Then
      expect(dialog.navigation.go).toHaveBeenCalledExactlyOnceWith(
        `/join?invite=${typed}`,
      );
    },
  );

  it("空のまま送ると、進まず、閉じず、入力を求める", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show();

    // When
    await user.click(next());

    // Then
    expect(dialog.navigation.go).not.toHaveBeenCalled();
    expect(dialog.onOpenChange).not.toHaveBeenCalled();
    expect(input()).toHaveAttribute("aria-invalid", "true");
    expect(input()).toHaveAccessibleDescription(t("codeRequired"));
  });

  it("Escは、進まずに閉じる", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show();
    await user.type(input(), "0123456789AB");

    // When
    await user.keyboard("{Escape}");

    // Then
    expect(dialog.navigation.go).not.toHaveBeenCalled();
    expect(dialog.onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });
});
