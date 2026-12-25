import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "@/profile";
import { createProfileRig } from "@/profile/profile-test-helpers";
import type { CallResult } from "@/session";
import { Dialog, DialogContent } from "@/ui";
import { AccountSettings } from "./account-settings";
import {
  createAccountHarness,
  renderWithAccount,
} from "./account-test-helpers";

const authText = translatorFor("auth");
const sharedText = translatorFor("shared");

const NETWORK_ERROR_MESSAGE = authText("failure.unreachable");

const failed = (kind: "rate_limited" | "unreachable"): CallResult => ({
  kind: "failed",
  failure: { kind },
});

// 設定の分類「アカウント」を描く。サインアウトは実物のセッションの手続きで、認証サービスの偽物の上で動く。
function setup({ inDialog = false }: { inDialog?: boolean } = {}) {
  const h = createAccountHarness();
  const parentOpenChange = vi.fn();
  const settings = (
    <ProfileProvider profile={createProfileRig("佐藤", "佐藤").profile}>
      <AccountSettings
        view="account"
        onMove={vi.fn()}
        onBack={vi.fn()}
        takeGoogleReturn={() => null}
      />
    </ProfileProvider>
  );
  renderWithAccount(
    h.account,
    inDialog ? (
      <Dialog open onOpenChange={parentOpenChange}>
        <DialogContent>{settings}</DialogContent>
      </Dialog>
    ) : (
      settings
    ),
  );
  return { ...h, parentOpenChange };
}

async function confirmSignOut(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: authText("signOut") }));
  await user.click(screen.getByTestId("confirm-dialog-confirm"));
}

describe("設定のサインアウト", () => {
  it("ボタンを押すと、サインアウトの確認ダイアログを表示し、まだ実行しない", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();

    // When
    await user.click(screen.getByRole("button", { name: authText("signOut") }));

    // Then
    expect(
      await screen.findByText(authText("signOutConfirm")),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: authText("signOutConfirmLabel") }),
    ).toBeInTheDocument();
    expect(h.authenticator.signOutHere).not.toHaveBeenCalled();
  });

  it("確認して終えられると、遷移元を付けずにサインインへ移り、実行中の表示のまま何も変えない(遷移で画面ごと捨てられる)", async () => {
    // Given
    const h = setup();
    const user = userEvent.setup();

    // When
    await confirmSignOut(user);

    // Then
    await waitFor(() =>
      expect(h.page.loadReplacing).toHaveBeenCalledExactlyOnceWith("/signin"),
    );
    expect(screen.getByText(authText("signOutConfirm"))).toBeInTheDocument();
    expect(screen.getByTestId("confirm-dialog-confirm")).toBeDisabled();
    expect(h.authenticator.signOutHere).toHaveBeenCalledTimes(1);
  });

  it("失敗した場合は、理由を表示してダイアログを開いたままにし、移らず、再度確認できる", async () => {
    // Given
    const h = setup();
    h.authenticator.signOutHere.mockResolvedValue(failed("rate_limited"));
    const user = userEvent.setup();

    // When
    await confirmSignOut(user);

    // Then
    expect(
      await screen.findByText(authText("failure.rate_limited")),
    ).toBeInTheDocument();
    expect(screen.getByText(authText("signOutConfirm"))).toBeInTheDocument();
    expect(screen.getByTestId("confirm-dialog-confirm")).toBeEnabled();
    expect(h.page.loadReplacing).not.toHaveBeenCalled();
  });

  it("オフラインでは、依頼を送らず、理由を表示してサインインを保つ", async () => {
    // Given
    const h = setup();
    h.connectivity.goOffline();
    const user = userEvent.setup();

    // When
    await confirmSignOut(user);

    // Then
    expect(
      await screen.findByText(authText("failure.offline")),
    ).toBeInTheDocument();
    expect(h.authenticator.signOutHere).not.toHaveBeenCalled();
    expect(h.page.loadReplacing).not.toHaveBeenCalled();
  });

  it("失敗した後は、ボタンを戻して再度確認でき、再度の確認が始まれば実行中の表示にする", async () => {
    // Given
    const h = setup();
    h.authenticator.signOutHere
      .mockResolvedValueOnce(failed("unreachable"))
      .mockImplementationOnce(() => new Promise<CallResult>(() => {}));
    const user = userEvent.setup();
    await confirmSignOut(user);
    await screen.findByText(NETWORK_ERROR_MESSAGE);
    const confirm = screen.getByTestId("confirm-dialog-confirm");
    await waitFor(() => expect(confirm).toBeEnabled());

    // When
    await user.click(confirm);

    // Then
    expect(confirm).toBeDisabled();
    expect(screen.queryByText(NETWORK_ERROR_MESSAGE)).not.toBeInTheDocument();
    expect(h.authenticator.signOutHere).toHaveBeenCalledTimes(2);
  });

  it("失敗の表示中にダイアログを閉じると、エラーを消す", async () => {
    // Given
    const h = setup();
    h.authenticator.signOutHere.mockResolvedValue(failed("unreachable"));
    const user = userEvent.setup();
    await confirmSignOut(user);
    await screen.findByText(NETWORK_ERROR_MESSAGE);

    // When
    await user.click(
      screen.getByRole("button", { name: sharedText("confirmCancel") }),
    );
    await user.click(screen.getByRole("button", { name: authText("signOut") }));

    // Then
    expect(screen.getByText(authText("signOutConfirm"))).toBeInTheDocument();
    expect(screen.queryByText(NETWORK_ERROR_MESSAGE)).not.toBeInTheDocument();
  });

  describe("他のダイアログ(設定パネル)の中に置いたとき", () => {
    it("確認のダイアログの外側の押下で、確認のダイアログだけを閉じ、親のダイアログは開いたままである", async () => {
      // Given
      const h = setup({ inDialog: true });
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("button", { name: authText("signOut") }),
      );
      await screen.findByText(authText("signOutConfirm"));
      const backdrops = document.querySelectorAll(
        '[role="presentation"][data-open]',
      );

      // When
      await user.click(backdrops[backdrops.length - 1]);

      // Then
      await waitFor(() =>
        expect(
          screen.queryByText(authText("signOutConfirm")),
        ).not.toBeInTheDocument(),
      );
      expect(h.parentOpenChange).not.toHaveBeenCalled();
    });
  });
});
