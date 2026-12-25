import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "@/profile";
import { createProfileRig } from "@/profile/profile-test-helpers";
import type { AccountSummary } from "@/session";
import { AccountSettings } from "./account-settings";
import {
  createAccountHarness,
  renderWithAccount,
} from "./account-test-helpers";

const settingsText = translatorFor("settings");
const authText = translatorFor("auth");
const profileText = translatorFor("profile");

const SUMMARY: AccountSummary = {
  userId: "user-1",
  email: "user@example.com",
  google: null,
};

function renderAccount({
  stored = SUMMARY,
  onMove = vi.fn(),
  profile = createProfileRig("佐藤", "佐藤"),
}: {
  stored?: AccountSummary;
  onMove?: () => void;
  profile?: ReturnType<typeof createProfileRig>;
} = {}) {
  const h = createAccountHarness({ stored, reading: stored });
  const rendered = renderWithAccount(
    h.account,
    <ProfileProvider profile={profile.profile}>
      <AccountSettings
        view="account"
        onMove={onMove}
        onBack={vi.fn()}
        takeGoogleReturn={() => null}
      />
    </ProfileProvider>,
  );
  return { ...h, ...rendered, profile };
}

describe("設定の分類「アカウント」", () => {
  it("ユーザー名、メールアドレス、Google認証、サインアウト、アカウント削除の行を、この順に出す", () => {
    // Given
    // When
    const { container } = renderAccount();

    // Then
    const text = container.textContent ?? "";
    const parts = [
      profileText("userName"),
      "佐藤",
      settingsText("userNameChange"),
      settingsText("emailRow"),
      "user@example.com",
      settingsText("emailChange"),
      settingsText("googleRow"),
      authText("linkGoogleAdd"),
      authText("signOut"),
      settingsText("deleteAccountRow"),
    ];
    // 一覧には入力欄を置かない(名前の変更は項目の画面で行う)。
    expect(screen.queryByRole("textbox")).toBeNull();
    // 同じ文言(「変更」)が複数の行にあるため、前の部分の後ろから探す。
    let from = 0;
    for (const part of parts) {
      const position = text.indexOf(part, from);
      expect(position, `${part}が前の部分より後に出る`).toBeGreaterThanOrEqual(
        0,
      );
      from = position + part.length;
    }
  });

  describe("ユーザー名の行", () => {
    const row = () =>
      screen.getByRole("link", {
        name: new RegExp(`^${profileText("userName")}`),
      });
    const pending = () => new Promise<never>(() => {});

    it("名前が未設定なら、名前の場所に「未設定」を出す", () => {
      // Given
      const profile = createProfileRig(null, null);

      // When
      renderAccount({ profile });

      // Then
      expect(row()).toHaveTextContent(profileText("userNamePlaceholder"));
    });

    it("端末に写しがあれば、待たずにその名前を出す", () => {
      // Given
      const profile = createProfileRig("佐藤", "佐藤");
      profile.select.mockReturnValue(pending());

      // When
      renderAccount({ profile });

      // Then
      expect(row()).toHaveTextContent("佐藤");
    });

    it.each([
      ["未応答", "pending"],
      ["失敗", "failed"],
    ] as const)(
      "端末に写しが無く、読み込みが%sの間は、名前の場所を空にし、「未設定」にせず、行は押せる",
      async (_name, reading) => {
        // Given
        const profile = createProfileRig("佐藤");
        profile.select.mockReturnValue(
          reading === "pending"
            ? pending()
            : Promise.resolve({
                data: null,
                error: { code: "XX000", message: "failed" },
                status: 500,
              }),
        );

        // When
        renderAccount({ profile });
        await act(async () => {});

        // Then
        expect(row()).not.toHaveTextContent(profileText("userNamePlaceholder"));
        expect(row()).toHaveTextContent(
          `${profileText("userName")}${settingsText("userNameChange")}`,
        );
        expect(row()).not.toHaveAttribute("aria-disabled");
      },
    );
  });
});
