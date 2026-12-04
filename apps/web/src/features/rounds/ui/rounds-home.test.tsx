import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { RoundListItem } from "../domain/round-list";
import {
  createFakeRoundProcedures,
  createFakeRoundsListStore,
  createFakeRoundWindow,
  roundListItem,
  stubCardLayout,
} from "./round-stores-test-helpers";
import {
  RoundProceduresProvider,
  RoundsListStoreProvider,
  RoundWindowProvider,
} from "./rounds-context";
import { RoundsHome } from "./rounds-home";

const roundsText = translatorFor("rounds");

// ホームは端末の記録だけを表示する。履歴の取得(loadList)を呼ばないことを確かめるため、取得の窓口も渡す。
let fake: ReturnType<typeof createFakeRoundsListStore>;
let fakeWindow: ReturnType<typeof createFakeRoundWindow>;
let procedures: ReturnType<typeof createFakeRoundProcedures>;

function renderHome() {
  // jsdomは幅を測れないため、全ての要素が入る寸法をスタブで与える。
  stubCardLayout();
  return render(
    <RoundWindowProvider roundWindow={fakeWindow.roundWindow}>
      <RoundsListStoreProvider store={fake.store}>
        <RoundProceduresProvider procedures={procedures}>
          <RoundsHome />
        </RoundProceduresProvider>
      </RoundsListStoreProvider>
    </RoundWindowProvider>,
    { wrapper: IntlTestProvider },
  );
}

const inProgress: RoundListItem[] = [
  roundListItem({ id: "round-1", total: 300 }),
  roundListItem({
    id: "round-2",
    name: "午後練習",
    roundDate: "2026-09-16",
    total: 280,
  }),
];

async function openDeleteDialog(
  user: ReturnType<typeof userEvent.setup>,
  roundName: string,
) {
  const item = screen.getByText(roundName).closest("li");
  if (!item) throw new Error(`round item not found: ${roundName}`);
  await user.click(within(item).getByTestId("round-menu-trigger"));
  await user.click(await screen.findByTestId("round-delete"));
}

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  fake = createFakeRoundsListStore();
  procedures = createFakeRoundProcedures();
  fakeWindow = createFakeRoundWindow();
  fakeWindow.setLocal({ inProgress: [] });
});

describe("RoundsHome", () => {
  describe("入力中のラウンドの表示", () => {
    it("端末の入力中のラウンドを実施日の新しい順にカードで表示し、ラウンドの開始ボタンも表示する", () => {
      // Given
      fakeWindow.setLocal({ inProgress });

      // When
      renderHome();

      // Then
      const cards = screen.getAllByRole("listitem");
      expect(cards).toHaveLength(2);
      expect(cards[0]).toHaveTextContent("午後練習");
      expect(cards[1]).toHaveTextContent("午前練習");
      expect(screen.getByText("2026/09/15")).toBeInTheDocument();
      expect(cards[1].textContent).toMatch(/300$/);
      expect(screen.getByTestId("new-round-fab")).toBeInTheDocument();
    });

    it("入力中が0件なら、見出しの下に入力中のラウンドがないことを示し、ラウンドの開始ボタンは表示する", () => {
      // Given
      fakeWindow.setLocal({ inProgress: [] });

      // When
      renderHome();

      // Then
      const heading = screen.getByRole("heading", {
        level: 2,
        name: roundsText("homeInProgressHeading"),
      });
      const notice = screen.getByText(roundsText("homeEmpty"));
      expect(
        heading.compareDocumentPosition(notice) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(screen.getByTestId("new-round-fab")).toBeInTheDocument();
    });

    it("端末の入力中をまだ読んでいなければ、見出しは表示し、カードも空の表示も出さず、ラウンドの開始ボタンは表示する", () => {
      // Given
      fakeWindow.roundWindow.localList.mockReturnValue(null);

      // When
      renderHome();

      // Then
      expect(
        screen.getByRole("heading", {
          level: 2,
          name: roundsText("homeInProgressHeading"),
        }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(screen.queryByText(roundsText("homeEmpty"))).toBeNull();
      expect(screen.getByTestId("new-round-fab")).toBeInTheDocument();
    });
  });

  describe("ラウンドの削除", () => {
    it("確認すると、そのラウンドを削除し、ダイアログがすぐ閉じ、カードから取り除く", async () => {
      // Given
      // 削除の保存は終わらない。
      procedures.deletion.deleteRound.mockReturnValue(new Promise(() => {}));
      fakeWindow.setLocal({ inProgress });
      const user = userEvent.setup();
      renderHome();
      await openDeleteDialog(user, "午前練習");
      expect(
        screen.getByText(
          roundsText("roundDeleteConfirmNamed", { name: "午前練習" }),
        ),
      ).toBeInTheDocument();

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(procedures.deletion.deleteRound).toHaveBeenCalledExactlyOnceWith(
        "round-1",
      );
      await waitFor(() => {
        expect(screen.queryByText("午前練習")).not.toBeInTheDocument();
      });
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
    });

    it("最後の1件を削除すると、入力中のラウンドがないことを示す", async () => {
      // Given
      fakeWindow.setLocal({ inProgress: [inProgress[0]] });
      const user = userEvent.setup();
      renderHome();
      await openDeleteDialog(user, "午前練習");

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(
        await screen.findByText(roundsText("homeEmpty")),
      ).toBeInTheDocument();
    });

    it("名前の有るラウンドのメニューボタンは名前を引用し、名前の無いラウンドのメニューボタンは「ラウンドのメニュー」にする", () => {
      // Given
      fakeWindow.setLocal({
        inProgress: [
          inProgress[0],
          roundListItem({
            id: "round-9",
            name: "",
            roundDate: "2026-09-17",
            total: 100,
          }),
        ],
      });

      // When
      renderHome();

      // Then
      expect(
        screen.getByRole("button", {
          name: roundsText("roundMenuLabelNamed", { name: "午前練習" }),
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: roundsText("roundMenuLabel") }),
      ).toBeInTheDocument();
    });

    it("名前の無いラウンドの削除確認は、名前を引用しない", async () => {
      // Given
      fakeWindow.setLocal({
        inProgress: [
          roundListItem({
            id: "round-9",
            name: "",
            roundDate: "2026-09-17",
            total: 100,
          }),
        ],
      });
      const user = userEvent.setup();
      renderHome();

      // When
      await openDeleteDialog(user, "2026/09/17");

      // Then
      expect(
        screen.getByText(roundsText("roundDeleteConfirm")),
      ).toBeInTheDocument();
    });

    it("キャンセルすると削除確認を閉じ、削除せず、カードに残す", async () => {
      // Given
      fakeWindow.setLocal({ inProgress });
      const user = userEvent.setup();
      renderHome();
      await openDeleteDialog(user, "午前練習");

      // When
      await user.click(screen.getByTestId("confirm-dialog-cancel"));

      // Then
      await waitFor(() => {
        expect(screen.queryByTestId("confirm-dialog-cancel")).toBeNull();
      });
      expect(procedures.deletion.deleteRound).not.toHaveBeenCalled();
      expect(screen.getByText("午前練習")).toBeInTheDocument();
    });
  });

  describe("カードからラウンドを抜ける", () => {
    const shared: RoundListItem[] = inProgress.map((round) => ({
      ...round,
      deletable: false,
    }));

    async function openLeaveDialog(
      user: ReturnType<typeof userEvent.setup>,
      roundName: string,
    ) {
      const item = screen.getByText(roundName).closest("li");
      if (!item) throw new Error(`round item not found: ${roundName}`);
      await user.click(within(item).getByTestId("round-menu-trigger"));
      await user.click(await screen.findByTestId("round-leave"));
    }

    async function setup(roundName: string) {
      const user = userEvent.setup();
      fakeWindow.setLocal({ inProgress: shared });
      renderHome();
      await openLeaveDialog(user, roundName);
      return user;
    }

    it("確認して抜けられると、移らずに抜ける操作を呼び、確認を閉じてカードを取り除く", async () => {
      // Given
      const user = await setup("午前練習");

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      await waitFor(() => {
        expect(screen.queryByText("午前練習")).not.toBeInTheDocument();
      });
      expect(procedures.members.leaveInPlace).toHaveBeenCalledExactlyOnceWith(
        "round-1",
      );
      expect(procedures.members.leave).not.toHaveBeenCalled();
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
      expect(screen.getByText("午後練習")).toBeInTheDocument();
    });

    it("抜けた後に別のカードで抜けると、処理中でない確認が開き、確定できる", async () => {
      // Given
      const user = await setup("午前練習");
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      await waitFor(() => {
        expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
      });
      await openLeaveDialog(user, "午後練習");
      const busy = screen
        .getByTestId("confirm-dialog-confirm")
        .getAttribute("aria-disabled");

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(busy).toBe("false");
      expect(procedures.members.leaveInPlace).toHaveBeenLastCalledWith(
        "round-2",
      );
    });

    it("未送信の記録があって抜けられない場合は、理由を確認に示し、カードを残す", async () => {
      // Given
      procedures.members.leaveInPlace.mockResolvedValue({
        write: {
          status: "ok",
          data: { applied: false, reason: "UNSENT_RECORDS" },
        },
        refresh: null,
      });
      const user = await setup("午前練習");

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(
        await screen.findByText(roundsText("membersFailure.unsentRecords")),
      ).toBeInTheDocument();
      expect(screen.getByText("午前練習")).toBeInTheDocument();
    });
  });
});
