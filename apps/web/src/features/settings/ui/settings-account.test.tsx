import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { CHANGE_EMAIL_HASH, DELETE_ACCOUNT_HASH } from "@/routes";
import { SettingsAccount } from "./settings-account";

const settingsText = translatorFor("settings");
const authText = translatorFor("auth");

const googleRowText = "google-row-content";

function renderAccount(
  overrides: { email?: string; onMove?: () => void; signOut?: ReactNode } = {},
) {
  return render(
    <SettingsAccount
      email={overrides.email ?? "user@example.com"}
      google={<span>{googleRowText}</span>}
      onMove={overrides.onMove ?? vi.fn()}
      signOut={
        overrides.signOut === undefined ? (
          <button type="button">{authText("signOut")}</button>
        ) : (
          overrides.signOut
        )
      }
    />,
    { wrapper: IntlTestProvider },
  );
}

describe("SettingsAccount", () => {
  it("メールアドレス、Google認証、サインアウト、アカウント削除の4行を出す", () => {
    // Given
    // When
    const { container } = renderAccount();

    // Then
    const text = container.textContent ?? "";
    for (const part of [
      settingsText("emailRow"),
      "user@example.com",
      settingsText("emailChange"),
      settingsText("googleRow"),
      googleRowText,
      authText("signOut"),
      settingsText("deleteAccountRow"),
    ]) {
      expect(text).toContain(part);
    }
  });

  it.each([
    ["emailChange", "email", CHANGE_EMAIL_HASH],
    ["deleteAccountRow", "delete-account", DELETE_ACCOUNT_HASH],
  ] as const)(
    "%sのリンクは経路表のハッシュを持ち、押すと既定の動作を止めて%sで移る操作を呼ぶ",
    async (textKey, view, hash) => {
      // Given
      const user = userEvent.setup();
      const onMove = vi.fn();
      const defaultPrevented = vi.fn((event: Event) => event.defaultPrevented);
      renderAccount({ onMove });
      // イベントが伝わりきった後の既定の動作の停止を、ドキュメントで受けて確かめる。
      document.addEventListener("click", defaultPrevented);
      const link = screen.getByRole("link", { name: settingsText(textKey) });

      // When
      await user.click(link);

      // Then
      document.removeEventListener("click", defaultPrevented);
      expect(link).toHaveAttribute("href", hash);
      expect(onMove).toHaveBeenCalledExactlyOnceWith(view);
      expect(defaultPrevented).toHaveReturnedWith(true);
    },
  );
});
