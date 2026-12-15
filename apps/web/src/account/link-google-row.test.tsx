import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { AccountSummary } from "@/session";
import { AccountSettings } from "./account-settings";
import {
  createAccountHarness,
  renderWithAccount,
} from "./account-test-helpers";
import type { GoogleReturn } from "./google-return";

const authText = translatorFor("auth");
const sharedText = translatorFor("shared");
const settingsText = translatorFor("settings");
const addName = `${settingsText("googleRow")}${authText("linkGoogleAdd")}`;
const removeName = `${settingsText("googleRow")}archer@gmail.example${authText("linkGoogleRemove")}`;

const WITHOUT_GOOGLE: AccountSummary = {
  userId: "user-1",
  email: "user@example.com",
  google: null,
};
const WITH_GOOGLE: AccountSummary = {
  userId: "user-1",
  email: "user@example.com",
  google: { id: "identity-1", email: "archer@gmail.example" },
};

const FAILURE_KEYS = [
  "failure.google_auth_failed",
  "failure.google_unlink_failed",
  "failure.google_link_taken",
] as const;

const pending = () => new Promise<never>(() => {});

// 設定の分類「アカウント」を描き、その「Google認証」の行を操作する。
function setup(
  options: {
    stored?: AccountSummary;
    read?: AccountSummary;
    offline?: boolean;
    googleReturn?: GoogleReturn;
  } = {},
) {
  const stored = options.stored ?? WITHOUT_GOOGLE;
  const h = createAccountHarness({
    offline: options.offline ?? false,
    stored,
    reading: options.read ?? stored,
  });
  const takeReturn = vi.fn(() => options.googleReturn ?? null);
  const mount = () =>
    renderWithAccount(
      h.account,
      <AccountSettings
        view="account"
        onMove={vi.fn()}
        onBack={vi.fn()}
        takeGoogleReturn={takeReturn}
      />,
    );
  return { authenticator: h.authenticator, rpc: h.rpc, takeReturn, mount };
}

function addButton() {
  return screen.getByRole("button", { name: addName });
}

function removeButton() {
  return screen.getByRole("button", { name: removeName });
}

describe("設定の「Google認証」の行", () => {
  describe("表示", () => {
    it("Googleが結び付いていないとき、「追加」を示し、アドレスを示さない", async () => {
      // Given
      const h = setup({ stored: WITHOUT_GOOGLE });

      // When
      h.mount();

      // Then
      expect(addButton()).toBeVisible();
      expect(screen.queryByRole("button", { name: removeName })).toBeNull();
      await waitFor(() =>
        expect(h.authenticator.readAccount).toHaveBeenCalled(),
      );
    });

    it("Googleが結び付いているとき、Googleのアドレスと「解除」を示す", async () => {
      // Given
      const h = setup({ stored: WITH_GOOGLE });

      // When
      h.mount();

      // Then
      expect(screen.getByText("archer@gmail.example")).toBeVisible();
      expect(removeButton()).toBeVisible();
      expect(screen.queryByRole("button", { name: addName })).toBeNull();
      await waitFor(() =>
        expect(h.authenticator.readAccount).toHaveBeenCalled(),
      );
    });
  });

  describe("追加", () => {
    it("「追加」を押すと追加が始まり、処理中として示し、再押下は何もしない", async () => {
      // Given
      const h = setup();
      h.authenticator.startGoogleLink.mockReturnValue(pending());
      h.mount();
      const user = userEvent.setup();

      // When
      await user.click(screen.getByText(settingsText("googleRow")));
      await user.click(addButton());

      // Then
      expect(h.authenticator.startGoogleLink).toHaveBeenCalledOnce();
      expect(addButton()).toBeDisabled();
    });

    it("追加の開始が失敗すると、Googleでの認証の失敗の理由を示し、処理中を解く", async () => {
      // Given
      const h = setup();
      h.authenticator.startGoogleLink.mockResolvedValue({
        kind: "failed",
        failure: { kind: "unreachable" },
      });
      h.mount();
      const user = userEvent.setup();

      // When
      await user.click(addButton());

      // Then
      expect(
        await screen.findByText(authText("failure.google_auth_failed")),
      ).toBeVisible();
      expect(addButton()).toBeEnabled();
    });

    it("オフラインでは、追加を始めず、オフラインの理由を示す", async () => {
      // Given
      const h = setup({ offline: true });
      h.mount();
      const user = userEvent.setup();

      // When
      await user.click(addButton());

      // Then
      expect(
        await screen.findByText(authText("failure.offline")),
      ).toBeVisible();
      expect(h.authenticator.startGoogleLink).not.toHaveBeenCalled();
      expect(addButton()).toBeEnabled();
    });

    it("移動中にbfcacheで復元されると、処理中を解く", async () => {
      // Given
      const h = setup();
      h.authenticator.startGoogleLink.mockReturnValue(pending());
      h.mount();
      const user = userEvent.setup();
      await user.click(addButton());

      // When
      act(() => {
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true }),
        );
      });

      // Then
      expect(addButton()).toBeEnabled();
    });
  });

  describe("解除", () => {
    it("「解除」を押すと確認を示し、キャンセルすると手続きを呼ばず元の行へ戻る", async () => {
      // Given
      const h = setup({ stored: WITH_GOOGLE });
      h.mount();
      const user = userEvent.setup();

      // When
      await user.click(screen.getByText("archer@gmail.example"));
      const dialog = await screen.findByRole("dialog");
      expect(h.authenticator.unlinkGoogle).not.toHaveBeenCalled();
      expect(
        within(dialog).getByText(authText("linkGoogleConfirm")),
      ).toBeVisible();
      await user.click(
        within(dialog).getByRole("button", {
          name: sharedText("confirmCancel"),
        }),
      );

      // Then
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(h.authenticator.unlinkGoogle).not.toHaveBeenCalled();
      expect(screen.getByText("archer@gmail.example")).toBeVisible();
    });

    it("確認で確定すると、解除中は確認の「解除」だけが処理中になり、行のボタンは処理中にならない", async () => {
      // Given
      const h = setup({ stored: WITH_GOOGLE });
      h.authenticator.unlinkGoogle.mockReturnValue(pending());
      h.mount();
      const user = userEvent.setup();
      const rowButton = removeButton();
      await user.click(rowButton);
      const dialog = await screen.findByRole("dialog");
      const confirm = within(dialog).getByTestId("confirm-dialog-confirm");

      // When
      await user.click(confirm);

      // Then
      await waitFor(() => expect(confirm).toBeDisabled());
      expect(rowButton).toBeEnabled();
      expect(screen.queryByRole("button", { name: addName })).toBeNull();
    });

    it("解除が成功すると、メールの手段を確かめてからGoogleの手段を解除し、確認が閉じて行が「追加」になり、知らせを出さない", async () => {
      // Given
      const h = setup({ stored: WITH_GOOGLE });
      h.mount();
      const user = userEvent.setup();
      await user.click(removeButton());
      const dialog = await screen.findByRole("dialog");
      h.authenticator.readAccount.mockResolvedValue(WITHOUT_GOOGLE);

      // When
      await user.click(within(dialog).getByTestId("confirm-dialog-confirm"));

      // Then
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(addButton()).toBeVisible();
      expect(h.rpc).toHaveBeenCalledOnce();
      expect(h.authenticator.unlinkGoogle).toHaveBeenCalledExactlyOnceWith(
        "identity-1",
      );
      expect(
        screen.queryByText(authText("failure.google_unlink_failed")),
      ).toBeNull();
    });

    it("解除が拒否されると、確認を開いたまま、確認のボタンの下に「Google認証の解除に失敗しました。」を示し、処理中を解く", async () => {
      // Given
      const h = setup({ stored: WITH_GOOGLE });
      h.authenticator.unlinkGoogle.mockResolvedValue(false);
      h.mount();
      const user = userEvent.setup();
      await user.click(removeButton());
      const dialog = await screen.findByRole("dialog");

      // When
      await user.click(within(dialog).getByTestId("confirm-dialog-confirm"));

      // Then
      const message = await within(dialog).findByRole("alert");
      expect(message).toHaveTextContent(
        authText("failure.google_unlink_failed"),
      );
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(
        within(dialog).getByTestId("confirm-dialog-confirm"),
      ).toBeEnabled();
      expect(
        screen.getAllByText(authText("failure.google_unlink_failed")),
      ).toHaveLength(1);
    });

    it("解除の失敗の後に確認を閉じると、失敗の表示を残さない", async () => {
      // Given
      const h = setup({ stored: WITH_GOOGLE });
      h.authenticator.unlinkGoogle.mockResolvedValue(false);
      h.mount();
      const user = userEvent.setup();
      await user.click(removeButton());
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByTestId("confirm-dialog-confirm"));
      await within(dialog).findByRole("alert");

      // When
      await user.click(within(dialog).getByTestId("confirm-dialog-cancel"));

      // Then
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(
        screen.queryByText(authText("failure.google_unlink_failed")),
      ).toBeNull();
    });
  });

  describe("マウント時", () => {
    it("戻りが無ければ、オンラインでは読み直し、読み直した内容を示す", async () => {
      // Given
      const h = setup({ stored: WITHOUT_GOOGLE, read: WITH_GOOGLE });

      // When
      h.mount();

      // Then
      expect(await screen.findByText("archer@gmail.example")).toBeVisible();
      expect(h.authenticator.readAccount).toHaveBeenCalledOnce();
      expect(h.takeReturn).toHaveBeenCalledOnce();
    });

    it("追加の戻りが成功なら、読み直して行を更新し、知らせを出さない", async () => {
      // Given
      const h = setup({
        stored: WITHOUT_GOOGLE,
        read: WITH_GOOGLE,
        googleReturn: { kind: "code", code: "c" },
      });

      // When
      h.mount();

      // Then
      expect(await screen.findByText("archer@gmail.example")).toBeVisible();
      for (const key of FAILURE_KEYS) {
        expect(screen.queryByText(authText(key))).toBeNull();
      }
    });

    it("追加の戻りが別のアカウントで使用中なら、その理由を段落で示し、行は元のままである", async () => {
      // Given
      const h = setup({
        stored: WITHOUT_GOOGLE,
        googleReturn: { kind: "taken" },
      });

      // When
      h.mount();

      // Then
      const message = await screen.findByText(
        authText("failure.google_link_taken"),
      );
      expect(message).toBeVisible();
      expect(addButton()).toBeVisible();
      expect(addButton()).not.toContainElement(message);
      await userEvent.setup().click(message);
      expect(h.authenticator.startGoogleLink).not.toHaveBeenCalled();
    });
  });
});
