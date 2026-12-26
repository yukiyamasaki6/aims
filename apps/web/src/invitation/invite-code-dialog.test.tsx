import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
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
  // 閉じる操作で実際に閉じる。
  function Opened() {
    const [open, setOpen] = useState(true);
    return (
      <InviteCodeDialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        title="参加の見出し"
        pathOf={(code) => `/join?invite=${code}`}
      />
    );
  }
  render(
    <InvitationProvider invitation={invitation} navigation={navigation}>
      <Opened />
    </InvitationProvider>,
    { wrapper: IntlTestProvider },
  );
  return { navigation, onOpenChange };
}

const input = () => screen.getByRole("textbox", { name: t("codeLabel") });
const next = () => screen.getByRole("button", { name: t("next") });

describe("InviteCodeDialog", () => {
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

  it("参加の画面への移動を待つ間は「次へ」が処理中で、移らないと決まると、入力を残してまた押せる", async () => {
    // Given
    const user = userEvent.setup();
    const moving = Promise.withResolvers<boolean>();
    const dialog = show();
    dialog.navigation.go.mockReturnValue(moving.promise);
    await user.type(input(), "ABCD");
    await user.click(next());
    expect(dialog.navigation.go).toHaveBeenCalledExactlyOnceWith(
      "/join?invite=ABCD",
    );
    expect(next()).toBeDisabled();

    // When
    await act(async () => moving.resolve(false));

    // Then
    expect(next()).toBeEnabled();
    expect(input()).toHaveValue("ABCD");
  });

  it("移動を待つ間に閉じると、待っている移動をやめる", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = show();
    dialog.navigation.go.mockReturnValue(new Promise<never>(() => {}));
    await user.type(input(), "ABCD");
    await user.click(next());
    const isLast = dialog.navigation.begin();

    // When
    await user.keyboard("{Escape}");

    // Then
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isLast()).toBe(false);
  });
});
