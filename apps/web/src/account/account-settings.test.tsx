import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { CHANGE_EMAIL_HASH, DELETE_ACCOUNT_HASH } from "@/routes";
import type { AccountSummary } from "@/session";
import { AccountSettings } from "./account-settings";
import {
  createAccountHarness,
  renderWithAccount,
} from "./account-test-helpers";

const settingsText = translatorFor("settings");
const authText = translatorFor("auth");

const SUMMARY: AccountSummary = {
  userId: "user-1",
  email: "user@example.com",
  google: null,
};

function renderAccount({
  stored = SUMMARY,
  onMove = vi.fn(),
}: {
  stored?: AccountSummary;
  onMove?: () => void;
} = {}) {
  const h = createAccountHarness({ stored, reading: stored });
  const rendered = renderWithAccount(
    h.account,
    <AccountSettings
      view="account"
      onMove={onMove}
      onBack={vi.fn()}
      takeGoogleReturn={() => null}
    />,
  );
  return { ...h, ...rendered };
}

describe("設定の分類「アカウント」", () => {
  it("メールアドレス、Google認証、サインアウト、アカウント削除の4行を、この順に出す", () => {
    // Given
    // When
    const { container } = renderAccount();

    // Then
    const text = container.textContent ?? "";
    const parts = [
      settingsText("emailRow"),
      "user@example.com",
      settingsText("emailChange"),
      settingsText("googleRow"),
      authText("linkGoogleAdd"),
      authText("signOut"),
      settingsText("deleteAccountRow"),
    ];
    const positions = parts.map((part) => text.indexOf(part));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("端末の概要の記録が書き換わると、新しいメールアドレスとGoogleの手段を示す", () => {
    // Given
    const h = renderAccount();

    // When
    act(() =>
      h.summaries.write({
        ...SUMMARY,
        email: "new@example.com",
        google: { id: "identity-1", email: "archer@gmail.example" },
      }),
    );

    // Then
    expect(screen.getByText("new@example.com")).toBeVisible();
    expect(screen.getByText("archer@gmail.example")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: `${settingsText("googleRow")}archer@gmail.example${authText("linkGoogleRemove")}`,
      }),
    ).toBeVisible();
  });

  it.each([
    ["メールの行名", settingsText("emailRow"), "email", CHANGE_EMAIL_HASH],
    ["メールの値", SUMMARY.email, "email", CHANGE_EMAIL_HASH],
    [
      "アカウント削除",
      settingsText("deleteAccountRow"),
      "delete-account",
      DELETE_ACCOUNT_HASH,
    ],
  ] as const)(
    "%sを押すと既定の動作を止めて対応する画面へ移る",
    async (_label, target, view, hash) => {
      // Given
      const user = userEvent.setup();
      const onMove = vi.fn();
      const defaultPrevented = vi.fn((event: Event) => event.defaultPrevented);
      renderAccount({ onMove });
      // イベントが伝わりきった後の既定の動作の停止を、ドキュメントで受けて確かめる。
      document.addEventListener("click", defaultPrevented);
      const link =
        view === "email"
          ? screen.getByRole("link", {
              name: `${settingsText("emailRow")}${SUMMARY.email}${settingsText("emailChange")}`,
            })
          : screen.getByRole("link", {
              name: settingsText("deleteAccountRow"),
            });

      // When
      await user.click(screen.getByText(target));

      // Then
      document.removeEventListener("click", defaultPrevented);
      expect(link).toHaveAttribute("href", hash);
      expect(onMove).toHaveBeenCalledExactlyOnceWith(view);
      expect(defaultPrevented).toHaveReturnedWith(true);
    },
  );
});
