import { act, screen, waitFor } from "@testing-library/react";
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

// 外れる操作の結果を、テストが決めるまで待たせる。決めたときに、成功なら画面が渡した動きを呼ぶ。
function holdLeave(membership: ReturnType<typeof createFakeMembership>) {
  let settle: (outcome: MemberOutcome) => void = () => {};
  membership.leave.mockImplementation(
    (_roundId, onLeft) =>
      new Promise((resolve) => {
        settle = (outcome) => {
          if (outcome.write.status === "ok" && outcome.write.data.applied) {
            onLeft();
          }
          resolve(outcome);
        };
      }),
  );
  return (outcome: MemberOutcome) => act(() => settle(outcome));
}

const LEFT: MemberOutcome = {
  write: { status: "ok", data: { applied: true } },
  refresh: null,
};

describe("RoundLeaveDialog", () => {
  it("確認すると、ラウンドから外れる操作を送り、外れたら画面が渡した動きを呼び、処理中のままにする", async () => {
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

    // When
    await user.click(submit());

    // Then
    expect(membership.leave).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      expect.any(Function),
    );
    expect(onLeft).toHaveBeenCalledOnce();
    expect(submit()).toBeDisabled();
  });

  it.each<[string, MemberOutcome, string]>([
    [
      "未送信の記録がある",
      {
        write: {
          status: "ok",
          data: { applied: false, reason: "UNSENT_RECORDS" },
        },
        refresh: null,
      },
      t("membersFailure.unsentRecords"),
    ],
    [
      "通信できない",
      { write: { status: "offline" }, refresh: null },
      t("membersFailure.offline"),
    ],
    [
      "サーバーの失敗",
      { write: { status: "error" }, refresh: "ok" },
      t("membersFailure.leaveFailed"),
    ],
  ])(
    "%sなら、確認の中に理由を示し、もう一度押せるようにし、閉じると理由を消す(R-E5)",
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

  it("外れる操作の結果を待つ間に確認が取り除かれたら、外れても画面が渡した動きを呼ばない", async () => {
    // Given
    const user = userEvent.setup();
    const membership = createFakeMembership();
    const settle = holdLeave(membership);
    const onLeft = vi.fn();
    const { rerenderWith } = await renderWithMembership(
      <RoundLeaveDialog
        open
        onClose={() => {}}
        roundId="round-1"
        onLeft={onLeft}
      />,
      membership,
    );
    await user.click(submit());
    rerenderWith(null);

    // When
    await settle(LEFT);

    // Then
    expect(onLeft).not.toHaveBeenCalled();
  });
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
