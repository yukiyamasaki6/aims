import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import type { MemberWrite } from "./member-outcome";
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
  it("開いたまま確認すると、送る前に外れた後の動きを1回受け取り、記録を複製して外れる操作を送り、外れたら動きを呼び、処理中のままにする", async () => {
    // Given
    const user = userEvent.setup();
    const membership = createFakeMembership();
    const onLeft = vi.fn(async () => true);
    const onConfirm = vi.fn(() => onLeft);
    await renderWithMembership(
      <RoundLeaveDialog
        onClose={() => {}}
        roundId="round-1"
        onConfirm={onConfirm}
      />,
      membership,
    );
    expect(onConfirm).not.toHaveBeenCalled();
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
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.invocationCallOrder[0]).toBeLessThan(
      membership.leave.mock.invocationCallOrder[0],
    );
    expect(onLeft).toHaveBeenCalledExactlyOnceWith("round-new");
    expect(submit()).toBeDisabled();
    expect(keepCopy()).toBeDisabled();
  });

  it("チェックを外して確認すると、文は変わらず、記録を複製せずに外れる操作を送る", async () => {
    // Given
    const user = userEvent.setup();
    const membership = createFakeMembership();
    await renderWithMembership(
      <RoundLeaveDialog
        onClose={() => {}}
        roundId="round-1"
        onConfirm={() => async () => true}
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

  it.each<[string, FetchResult<MemberWrite>, string]>([
    [
      "未送信の記録がある",
      {
        status: "ok",
        data: { applied: false, reason: "UNSENT_RECORDS" },
      },
      t("membersFailure.unsentRecords"),
    ],
    ["通信できない", { status: "offline" }, t("membersFailure.offline")],
    ["サーバーの失敗", { status: "error" }, t("membersFailure.leaveFailed")],
  ])(
    "%sなら、確認の中に理由を示し、もう一度押せるようにする。閉じると`onClose`を呼ぶ",
    async (_case, outcome, message) => {
      // Given
      const user = userEvent.setup();
      const membership = createFakeMembership();
      membership.leave.mockResolvedValue(outcome);
      const onClose = vi.fn();
      const onLeft = vi.fn();
      await renderWithMembership(
        <RoundLeaveDialog
          onClose={onClose}
          roundId="round-1"
          onConfirm={() => onLeft}
        />,
        membership,
      );
      await user.click(submit());
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(submit()).toBeEnabled();
      expect(onLeft).not.toHaveBeenCalled();

      // When
      await user.click(screen.getByTestId("confirm-dialog-cancel"));

      // Then
      expect(onClose).toHaveBeenCalledOnce();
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
