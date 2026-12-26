import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "@/profile";
import {
  createProfileRig,
  PROFILE_FAILED,
} from "@/profile/profile-test-helpers";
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

    it("端末に写しがあれば、待たずにその名前を出す", () => {
      // Given
      const profile = createProfileRig("佐藤", "佐藤");
      profile.select.mockReturnValue(pending());

      // When
      renderAccount({ profile });

      // Then
      expect(row()).toHaveTextContent("佐藤");
    });

    it("端末に名前が無ければ、応答を待つ間は「未設定」を出して押せ、届くとその名前に替わる", async () => {
      // Given
      const profile = createProfileRig("佐藤");
      const reply =
        Promise.withResolvers<Awaited<ReturnType<typeof profile.select>>>();
      profile.select.mockReturnValue(reply.promise);
      renderAccount({ profile });
      expect(row()).toHaveTextContent(profileText("userNamePlaceholder"));
      expect(row()).not.toHaveAttribute("aria-disabled");

      // When
      await act(async () =>
        reply.resolve({ data: { name: "佐藤" }, error: null, status: 200 }),
      );

      // Then
      expect(row()).toHaveTextContent("佐藤");
      expect(row()).not.toHaveTextContent(profileText("userNamePlaceholder"));
    });

    it("端末に名前が無く、読み込みに失敗しても、「未設定」を出して押せる", async () => {
      // Given
      const profile = createProfileRig("佐藤");
      profile.select.mockResolvedValue(PROFILE_FAILED);

      // When
      renderAccount({ profile });
      await act(async () => {});

      // Then
      expect(row()).toHaveTextContent(profileText("userNamePlaceholder"));
      expect(row()).not.toHaveAttribute("aria-disabled");
    });
  });
});
