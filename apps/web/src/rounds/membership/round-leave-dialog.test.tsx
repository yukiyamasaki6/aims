import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import type { MemberOutcome } from "./member-outcome";
import {
  createFakeMembership,
  renderWithMembership,
} from "./membership-test-helpers";
import { RoundLeaveDialog, useRoundCardLeave } from "./round-leave-dialog";

const t = translatorFor("rounds");

const submit = () =>
  screen.getByRole("button", { name: t("membersLeaveSubmit") });

beforeEach(async () => {
  await resetIndexedDb();
});

const keepCopy = () =>
  screen.getByRole("checkbox", { name: t("membersLeaveKeepCopy") });

describe("RoundLeaveDialog", () => {
  it("開いたまま確認すると、記録を複製して外れる操作を送り、外れたら画面が渡した動きを呼び、処理中のままにする", async () => {
    // Given
    const user = userEvent.setup();
    const membership = createFakeMembership();
    const onLeft = vi.fn();
    await renderWithMembership(
      <RoundLeaveDialog
        open
        onClose={() => {}}
        roundId="round-1"
        onLeft={onLeft}
      />,
      membership,
    );
    expect(screen.getByText(t("membersLeaveConfirm"))).toBeInTheDocument();
    expect(screen.getByText(t("membersLeaveKeepCopyNote"))).toBeInTheDocument();
    expect(keepCopy()).toBeChecked();
    expect(keepCopy()).toHaveAccessibleDescription(
      t("membersLeaveKeepCopyNote"),
    );

    // When
    await user.click(submit());

    // Then
    expect(membership.leave).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      true,
      expect.any(Function),
    );
    expect(onLeft).toHaveBeenCalledOnce();
    expect(submit()).toBeDisabled();
    expect(keepCopy()).toBeDisabled();
  });

  it("チェックを外して確認すると、文は変わらず、記録を複製せずに外れる操作を送る", async () => {
    // Given
    const user = userEvent.setup();
    const membership = createFakeMembership();
    await renderWithMembership(
      <RoundLeaveDialog
        open
        onClose={() => {}}
        roundId="round-1"
        onLeft={() => {}}
      />,
      membership,
    );
    await user.click(keepCopy());
    expect(keepCopy()).not.toBeChecked();
    expect(screen.getByText(t("membersLeaveConfirm"))).toBeInTheDocument();
    expect(screen.getByText(t("membersLeaveKeepCopyNote"))).toBeInTheDocument();

    // When
    await user.click(submit());

    // Then
    expect(membership.leave).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      false,
      expect.any(Function),
    );
  });

  it("チェックを外してキャンセルし、もう一度開くと、チェックが有効に戻る", async () => {
    // Given
    const user = userEvent.setup();
    const dialog = (open: boolean) => (
      <RoundLeaveDialog
        open={open}
        onClose={() => {}}
        roundId="round-1"
        onLeft={() => {}}
      />
    );
    const { rerenderWith } = await renderWithMembership(
      dialog(true),
      createFakeMembership(),
    );
    await user.click(keepCopy());
    await user.click(screen.getByTestId("confirm-dialog-cancel"));

    // When
    rerenderWith(dialog(false));
    rerenderWith(dialog(true));

    // Then
    expect(keepCopy()).toBeChecked();
  });

  it.each<[string, MemberOutcome, string]>([
    [
      "未送信の記録がある",
      {
        write: {
          status: "ok",
          data: { applied: false, reason: "UNSENT_RECORDS" },
        },
      },
      t("membersFailure.unsentRecords"),
    ],
    [
      "通信できない",
      { write: { status: "offline" } },
      t("membersFailure.offline"),
    ],
    [
      "サーバーの失敗",
      { write: { status: "error" } },
      t("membersFailure.leaveFailed"),
    ],
  ])(
    "%sなら、確認の中に理由を示し、もう一度押せるようにし、閉じると理由を消す",
    async (_case, outcome, message) => {
      // Given
      const user = userEvent.setup();
      const membership = createFakeMembership();
      membership.leave.mockResolvedValue(outcome);
      const onClose = vi.fn();
      const onLeft = vi.fn();
      const { rerenderWith } = await renderWithMembership(
        <RoundLeaveDialog
          open
          onClose={onClose}
          roundId="round-1"
          onLeft={onLeft}
        />,
        membership,
      );
      await user.click(submit());
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(submit()).toBeEnabled();
      expect(onLeft).not.toHaveBeenCalled();

      // When
      await user.click(screen.getByTestId("confirm-dialog-cancel"));
      rerenderWith(
        <RoundLeaveDialog
          open
          onClose={onClose}
          roundId="round-1"
          onLeft={onLeft}
        />,
      );

      // Then
      expect(onClose).toHaveBeenCalledOnce();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
    },
  );
});

function CardHost({ onLeft }: { onLeft?: (roundId: string) => void }) {
  const { requestLeave, dialog } = useRoundCardLeave(onLeft);
  return (
    <>
      <button type="button" onClick={() => requestLeave({ id: "round-7" })}>
        外れる
      </button>
      {dialog}
    </>
  );
}

describe("useRoundCardLeave", () => {
  it("カードから求めると、そのラウンドの確認を開き、外れたら確認を閉じて、外れたラウンドを知らせる", async () => {
    // Given
    const user = userEvent.setup();
    const membership = createFakeMembership();
    const onLeft = vi.fn();
    await renderWithMembership(<CardHost onLeft={onLeft} />, membership);
    await user.click(screen.getByRole("button", { name: "外れる" }));

    // When
    await user.click(submit());

    // Then
    expect(membership.leave.mock.calls[0][0]).toBe("round-7");
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(t("membersLeaveConfirm"))).toBeNull();
    expect(onLeft).toHaveBeenCalledExactlyOnceWith("round-7");
  });

  it("外れずに閉じると、確認を閉じる。知らせる先が無くても外れられる", async () => {
    // Given
    const user = userEvent.setup();
    await renderWithMembership(<CardHost />, createFakeMembership());
    await user.click(screen.getByRole("button", { name: "外れる" }));
    await user.click(screen.getByTestId("confirm-dialog-cancel"));
    await waitFor(() =>
      expect(screen.queryByText(t("membersLeaveConfirm"))).toBeNull(),
    );

    // When
    await user.click(screen.getByRole("button", { name: "外れる" }));
    await user.click(submit());

    // Then
    await waitFor(() =>
      expect(screen.queryByText(t("membersLeaveConfirm"))).toBeNull(),
    );
  });
});
