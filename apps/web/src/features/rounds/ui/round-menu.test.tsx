import {
  act,
  render as renderWithoutStore,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeRoundProcedures } from "@/features/rounds/ui/round-stores-test-helpers";
import { RoundProceduresProvider } from "@/features/rounds/ui/rounds-context";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { RoundMemberOutcome } from "../domain/round-members";
import { RoundMenu } from "./round-menu";

const roundsText = translatorFor("rounds");

// 削除して離れる手続きは境界として偽の手続きの入れ物のdeleteRoundAndLeaveで受ける。遷移の順序は手続きのテストが確かめる。
let procedures: ReturnType<typeof createFakeRoundProcedures>;

function render(ui: ReactElement) {
  return renderWithoutStore(
    <IntlTestProvider>
      <RoundProceduresProvider procedures={procedures}>
        {ui}
      </RoundProceduresProvider>
    </IntlTestProvider>,
  );
}

async function openLeaveConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("round-menu-trigger"));
  await user.click(await screen.findByTestId("round-leave"));
}

async function openDeleteConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("round-menu-trigger"));
  await user.click(await screen.findByTestId("round-delete"));
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  procedures = createFakeRoundProcedures();
});

describe("RoundMenu", () => {
  describe("ラウンドの削除", () => {
    it("削除を選ぶと、ラウンドの名前を引用せず、記録したスコアがすべて失われることを示す確認ダイアログを開く", async () => {
      // Given
      const user = userEvent.setup();
      render(<RoundMenu roundId="round-1" shared={false} />);
      await user.click(screen.getByTestId("round-menu-trigger"));

      // When
      await user.click(await screen.findByTestId("round-delete"));

      // Then
      expect(
        screen.getByText(roundsText("roundDeleteConfirm")),
      ).toBeInTheDocument();
    });

    it("確認すると、ダイアログを閉じ、そのラウンドの削除して離れる手続きを呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      render(<RoundMenu roundId="round-1" shared={false} />);
      await openDeleteConfirm(user);

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(
        procedures.leaving.deleteRoundAndLeave,
      ).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        "home",
        expect.any(Function),
      );
      await waitFor(() => {
        expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
      });
    });

    it("履歴から開いた詳細では、遷移元を履歴にして削除して離れる手続きを呼ぶ", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds/round-1?from=history");
      const user = userEvent.setup();
      render(<RoundMenu roundId="round-1" shared={false} />);
      await openDeleteConfirm(user);

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(
        procedures.leaving.deleteRoundAndLeave,
      ).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        "history",
        expect.any(Function),
      );
    });

    it("削除して離れる手続きへ渡す画面が残っているかの判定は、メニューが取り除かれると偽になる", async () => {
      // Given
      const user = userEvent.setup();
      const { unmount } = render(
        <RoundMenu roundId="round-1" shared={false} />,
      );
      await openDeleteConfirm(user);
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      const isCurrent = procedures.leaving.deleteRoundAndLeave.mock
        .calls[0][2] as () => boolean;
      const beforeUnmount = isCurrent();

      // When
      unmount();

      // Then
      expect(beforeUnmount).toBe(true);
      expect(isCurrent()).toBe(false);
    });

    it("削除して離れる手続きが終わるまでの間も、ダイアログはすぐ閉じる", async () => {
      // Given
      const leaving = Promise.withResolvers<void>();
      procedures.leaving.deleteRoundAndLeave.mockReturnValue(leaving.promise);
      const user = userEvent.setup();
      render(<RoundMenu roundId="round-1" shared={false} />);
      await openDeleteConfirm(user);

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
      leaving.resolve();
    });
  });

  describe("メニューの項目", () => {
    it.each([
      ["ほかに所有者がいない", false, "round-delete", "round-leave"],
      ["ほかに所有者がいる", true, "round-leave", "round-delete"],
    ])(
      "%sラウンドでは、項目を1つだけ出す",
      async (_name, shared, shown, hidden) => {
        // Given
        const user = userEvent.setup();
        render(<RoundMenu roundId="round-1" shared={shared} />);

        // When
        await user.click(screen.getByTestId("round-menu-trigger"));

        // Then
        expect(await screen.findByTestId(shown)).toBeInTheDocument();
        expect(screen.queryByTestId(hidden)).toBeNull();
      },
    );
  });

  describe("ラウンドから抜ける", () => {
    it("確認を確定すると、遷移元を渡して抜ける操作を呼び、終わるまで確認は処理中になる", async () => {
      // Given
      window.history.replaceState(null, "", "/rounds/round-1?from=history");
      procedures.members.leave.mockReturnValue(new Promise<never>(() => {}));
      const user = userEvent.setup();
      render(<RoundMenu roundId="round-1" shared />);
      await openLeaveConfirm(user);

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(procedures.members.leave).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        "history",
        expect.any(Function),
      );
      expect(screen.getByTestId("confirm-dialog-confirm")).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });

    it("抜けられた後も、確認は処理中のままにする", async () => {
      // Given
      const user = userEvent.setup();
      render(<RoundMenu roundId="round-1" shared />);
      await openLeaveConfirm(user);

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      await waitFor(() =>
        expect(procedures.members.leave).toHaveBeenCalledOnce(),
      );
      expect(screen.getByTestId("confirm-dialog-confirm")).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });

    it("抜ける操作へ渡す画面が残っているかの判定は、メニューが取り除かれると偽になる", async () => {
      // Given
      const user = userEvent.setup();
      const { unmount } = render(<RoundMenu roundId="round-1" shared />);
      await openLeaveConfirm(user);
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      const isCurrent = procedures.members.leave.mock
        .calls[0][2] as () => boolean;
      const beforeUnmount = isCurrent();

      // When
      unmount();

      // Then
      expect(beforeUnmount).toBe(true);
      expect(isCurrent()).toBe(false);
    });

    // ほかの所有者がいなくなっていて拒否され、取り直しで項目が削除に替わった状態にする。
    async function rejectAsSoleOwner(user: ReturnType<typeof userEvent.setup>) {
      const leaving = Promise.withResolvers<RoundMemberOutcome>();
      procedures.members.leave.mockReturnValue(leaving.promise);
      const { rerender } = render(<RoundMenu roundId="round-1" shared />);
      await openLeaveConfirm(user);
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      rerender(
        <IntlTestProvider>
          <RoundProceduresProvider procedures={procedures}>
            <RoundMenu roundId="round-1" shared={false} />
          </RoundProceduresProvider>
        </IntlTestProvider>,
      );
      await act(async () =>
        leaving.resolve({
          write: {
            status: "ok",
            data: { applied: false, reason: "SOLE_OWNER" },
          },
          refresh: { status: "ok", data: null },
        }),
      );
    }

    it("ほかの所有者がいないと拒否された場合は、項目が削除に替わっても、確認を開いたまま理由を示す", async () => {
      // Given
      const user = userEvent.setup();

      // When
      await rejectAsSoleOwner(user);

      // Then
      expect(
        screen.getByText(roundsText("membersFailure.soleOwner")),
      ).toBeInTheDocument();
      expect(screen.getByTestId("confirm-dialog-confirm")).toHaveAttribute(
        "aria-disabled",
        "false",
      );
    });

    it("理由を示した確認を閉じると、理由は消える", async () => {
      // Given
      const user = userEvent.setup();
      await rejectAsSoleOwner(user);

      // When
      await user.click(screen.getByTestId("confirm-dialog-cancel"));

      // Then
      await waitFor(() =>
        expect(
          screen.queryByText(roundsText("membersFailure.soleOwner")),
        ).toBeNull(),
      );
    });
  });
});
