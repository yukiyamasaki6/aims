import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import type { RoundOwner } from "../rules";
import type {
  MemberFailure,
  MemberOutcome,
  MemberRejection,
} from "./member-outcome";
import {
  createFakeMembership,
  renderWithMembership,
} from "./membership-test-helpers";
import { RoundMembersDialog } from "./round-members-dialog";

const t = translatorFor("rounds");

const self: RoundOwner = { user_id: "user-1", shooter_number: 1, name: null };
const sato: RoundOwner = { user_id: "user-2", shooter_number: 2, name: "佐藤" };
const suzuki: RoundOwner = {
  user_id: "user-3",
  shooter_number: null,
  name: "鈴木",
};
// 認証中の利用者(user-1)は名前を持たず番号1、佐藤は番号2、鈴木は番号を持たない。
const owners = [self, sato, suzuki];

type Procedures = ReturnType<typeof createFakeMembership>;

// ダイアログの開閉を持つ入れ物。閉じた後は「開く」で開き直す。
function Host({ ownersNow }: { ownersNow: RoundOwner[] }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        開く
      </button>
      <RoundMembersDialog
        open={open}
        onOpenChange={setOpen}
        roundId="round-1"
        owners={ownersNow}
      />
    </>
  );
}

async function renderDialog(procedures: Procedures, initial = owners) {
  const rendered = await renderWithMembership(
    <Host ownersNow={initial} />,
    procedures,
  );
  return {
    // 画面の状態の所有者を差し替える。
    setOwners: (next: RoundOwner[]) =>
      rendered.rerenderWith(<Host ownersNow={next} />),
  };
}

const slotSelect = (n: number) =>
  screen.getByTestId(`shooter-slot-select-${n}`);
type User = ReturnType<typeof userEvent.setup>;

// 射手の行の選択欄で、選択肢を選ぶ。
async function choose(user: User, n: number, option: string) {
  await user.click(slotSelect(n));
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(async () => {
  await resetIndexedDb();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RoundMembersDialog", () => {
  describe("開閉と重ね方", () => {
    it("開くと「射手を登録」を示し、ラウンドの内容を取得する", async () => {
      // Given
      const procedures = createFakeMembership();

      // When
      await renderDialog(procedures);

      // Then
      expect(
        screen.getByRole("dialog", { name: t("membersTitle") }),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(procedures.load).toHaveBeenCalledExactlyOnceWith("round-1"),
      );
    });
  });

  describe("射手の表", () => {
    it("射手の行は1〜4で、選択欄に番号を持つ所有者か「未登録」を出し、名前の無い本人は「自分」にする", async () => {
      // Given
      const procedures = createFakeMembership();

      // When
      await renderDialog(procedures);

      // Then
      expect(
        within(
          screen.getByRole("table", { name: t("membersShooterColumn") }),
        ).getAllByRole("row"),
      ).toHaveLength(4);
      expect(slotSelect(1)).toHaveTextContent(t("selfName"));
      expect(slotSelect(2)).toHaveTextContent("佐藤");
      expect(slotSelect(3)).toHaveTextContent(t("membersUnassigned"));
      expect(slotSelect(4)).toHaveTextContent(t("membersUnassigned"));
    });

    it("選択欄の選択肢は、「未登録」と所有者の全員である", async () => {
      // Given
      const user = userEvent.setup();
      await renderDialog(createFakeMembership());

      // When
      await user.click(slotSelect(3));

      // Then
      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual([
        t("membersUnassigned"),
        t("selfName"),
        "佐藤",
        "鈴木",
      ]);
    });

    it("射手の割り当てだけを持ち、閉じる操作、所有者の一覧、追加・取消、招待の操作を持たない", async () => {
      // Given
      const procedures = createFakeMembership();

      // When
      await renderDialog(procedures);

      // Then
      const dialog = screen.getByRole("dialog", { name: t("membersTitle") });
      expect(within(dialog).queryByRole("list")).toBeNull();
      expect(within(dialog).queryByRole("heading", { level: 3 })).toBeNull();
      expect(within(dialog).queryAllByRole("button")).toEqual([]);
    });

    it("行で「未登録」を選ぶと、確認なしでその番号の持ち主から番号を外す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      await renderDialog(procedures);

      // When
      await choose(user, 2, t("membersUnassigned"));

      // Then
      expect(procedures.setNumber).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        "user-2",
        null,
      );
    });

    it("行で所有者を選ぶと、確認なしでその所有者にその番号を割り当てる", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      await renderDialog(procedures);

      // When
      await choose(user, 2, "鈴木");

      // Then
      expect(procedures.setNumber).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        "user-3",
        2,
      );
    });

    it("空きの行で「未登録」を選んでも、送らない", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      await renderDialog(procedures);

      // When
      await choose(user, 3, t("membersUnassigned"));

      // Then
      expect(procedures.setNumber).not.toHaveBeenCalled();
    });
  });

  describe("処理中", () => {
    it("番号の変更の処理中は、前の持ち主から外して付け替えた後の割り当てを示し、選択欄を無効にする", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      procedures.setNumber.mockReturnValue(new Promise<never>(() => {}));
      await renderDialog(procedures);

      // When
      await choose(user, 2, t("selfName"));

      // Then
      expect(slotSelect(1)).toHaveTextContent(t("membersUnassigned"));
      expect(slotSelect(2)).toHaveTextContent(t("selfName"));
      for (const n of [1, 2, 3, 4]) expect(slotSelect(n)).toBeDisabled();
    });

    it("番号を持つほかの所有者を選ぶ処理中は、その行を選んだ所有者に替え、ほかの行は変えない", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      procedures.setNumber.mockReturnValue(new Promise<never>(() => {}));
      await renderDialog(procedures);

      // When
      await choose(user, 2, "鈴木");

      // Then
      expect(slotSelect(1)).toHaveTextContent(t("selfName"));
      expect(slotSelect(2)).toHaveTextContent("鈴木");
      expect(slotSelect(3)).toHaveTextContent(t("membersUnassigned"));
    });

    it("番号を外す処理中は、対象の行だけを「未登録」にし、ほかの行は変えない", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      procedures.setNumber.mockReturnValue(new Promise<never>(() => {}));
      await renderDialog(procedures);

      // When
      await choose(user, 2, t("membersUnassigned"));

      // Then
      expect(slotSelect(1)).toHaveTextContent(t("selfName"));
      expect(slotSelect(2)).toHaveTextContent(t("membersUnassigned"));
      expect(slotSelect(3)).toHaveTextContent(t("membersUnassigned"));
    });

    it("応答が届いた後は、取り直しを待たずに選択欄を有効に戻し、取り直しが届くまで変更後の割り当てを示す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      procedures.setNumber.mockResolvedValue({
        write: { status: "ok", data: { applied: true } },
      });
      await renderDialog(procedures);

      // When
      await choose(user, 2, t("selfName"));

      // Then
      expect(slotSelect(1)).toHaveTextContent(t("membersUnassigned"));
      expect(slotSelect(2)).toHaveTextContent(t("selfName"));
      for (const n of [1, 2, 3, 4]) expect(slotSelect(n)).toBeEnabled();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("取り直しが届いた後", () => {
    it("所有者が変わると、変更後の割り当てではなく、届いた所有者を示す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      const view = await renderDialog(procedures);
      await choose(user, 2, t("selfName"));

      // When
      view.setOwners([
        { ...self, shooter_number: 3 },
        { ...sato, shooter_number: 2 },
        suzuki,
      ]);

      // Then
      expect(slotSelect(1)).toHaveTextContent(t("membersUnassigned"));
      expect(slotSelect(2)).toHaveTextContent("佐藤");
      expect(slotSelect(3)).toHaveTextContent(t("selfName"));
    });

    it("効かなかった変更の割り当ては、示さない", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = createFakeMembership();
      procedures.setNumber.mockResolvedValue({
        write: { status: "ok", data: { applied: false, reason: "NOT_OWNER" } },
      });
      await renderDialog(procedures);

      // When
      await choose(user, 2, t("selfName"));

      // Then
      await screen.findByText(t("membersFailure.setNumberFailed"));
      expect(slotSelect(1)).toHaveTextContent(t("selfName"));
      expect(slotSelect(2)).toHaveTextContent("佐藤");
    });
  });

  describe("失敗", () => {
    const failedWrite: MemberOutcome = {
      write: { status: "error" },
    };
    const rejected = (reason: MemberRejection): MemberOutcome => ({
      write: { status: "ok", data: { applied: false, reason } },
    });

    it.each<[string, MemberOutcome, MemberFailure]>([
      ["通信できない", { write: { status: "offline" } }, "offline"],
      ["ラウンドが端末だけにある(MISSING)", rejected("MISSING"), "unsent"],
      [
        "対象が所有者でない(NOT_OWNER)",
        rejected("NOT_OWNER"),
        "setNumberFailed",
      ],
    ])(
      "番号の変更で%sなら、その理由を重ねたダイアログに示す",
      async (_case, outcome, message) => {
        // Given
        const user = userEvent.setup();
        const procedures = createFakeMembership();
        procedures.setNumber.mockResolvedValue(outcome);
        await renderDialog(procedures);

        // When
        await choose(user, 2, t("membersUnassigned"));

        // Then
        expect(
          await screen.findByText(t(`membersFailure.${message}`)),
        ).toBeInTheDocument();
      },
    );

    it.each<[string, MemberOutcome]>([
      ["ラウンドが削除済み(DISABLED)", rejected("DISABLED")],
      ["呼び出し元が所有者でない(FORBIDDEN)", rejected("FORBIDDEN")],
    ])(
      "番号の変更で%sなら、裏の取り直しで画面が切り替わるため、何も示さない",
      async (_case, outcome) => {
        // Given
        const user = userEvent.setup();
        const procedures = createFakeMembership();
        procedures.setNumber.mockResolvedValue(outcome);
        await renderDialog(procedures);

        // When
        await choose(user, 2, t("membersUnassigned"));

        // Then
        await waitFor(() => expect(slotSelect(2)).toBeEnabled());
        expect(screen.queryByRole("alert")).toBeNull();
      },
    );

    it.each([
      [
        "「閉じる」",
        (user: User) =>
          user.click(screen.getByRole("button", { name: t("membersClose") })),
      ],
      ["Esc", (user: User) => user.keyboard("{Escape}")],
    ])(
      "番号の変更が失敗すると、重ねたダイアログに文言を出し、%sで閉じると消える",
      async (_name, close) => {
        // Given
        const user = userEvent.setup();
        const procedures = createFakeMembership();
        procedures.setNumber.mockResolvedValue(failedWrite);
        await renderDialog(procedures);
        await choose(user, 2, t("membersUnassigned"));
        const message = await screen.findByText(
          t("membersFailure.setNumberFailed"),
        );
        expect(message.closest("[role='dialog']")).not.toBe(
          screen.getByTestId("round-members-dialog"),
        );

        // When
        await close(user);

        // Then
        await waitFor(() =>
          expect(
            screen.queryByText(t("membersFailure.setNumberFailed")),
          ).not.toBeInTheDocument(),
        );
        expect(screen.getByTestId("round-members-dialog")).toBeInTheDocument();
      },
    );
  });
});
