import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { NEW_TEAM_PATH } from "@/routes";
import type { HistoryPeople } from "../domain/history-people";
import type { RoundMemberOutcome } from "../domain/round-members";
import type { RoundOwner } from "../domain/scorecard-types";
import { RoundMembersDialog } from "./round-members-dialog";
import { createFakeRoundProcedures } from "./round-stores-test-helpers";
import { RoundProceduresProvider } from "./rounds-context";
import { stubTagBoardRects } from "./tag-board-test-helpers";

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

const morning = {
  id: "team-morning",
  name: "朝練",
  members: [
    { id: "user-1", name: "わたなべ" },
    { id: "user-2", name: "佐藤" },
    { id: "user-4", name: "田中" },
  ],
};
const night = {
  id: "team-night",
  name: "夜練",
  members: [
    { id: "user-1", name: "わたなべ" },
    { id: "user-5", name: "高橋" },
  ],
};
const peopleOf = (...teams: HistoryPeople["teams"]): HistoryPeople => ({
  selfId: "user-1",
  selfName: "わたなべ",
  teams,
});

const loaded = (
  people: HistoryPeople = peopleOf(morning),
  cancellableIds: string[] = [],
) => ({ status: "ok" as const, data: { people, cancellableIds } });

const done: RoundMemberOutcome = {
  write: { status: "ok", data: { applied: true } },
  refresh: { status: "ok", data: null },
};

type Procedures = ReturnType<typeof createFakeRoundProcedures>;

function proceduresWith(source = loaded()): Procedures {
  const procedures = createFakeRoundProcedures();
  procedures.members.load.mockResolvedValue(source);
  return procedures;
}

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

function renderDialog(procedures: Procedures, initial = owners) {
  const tree = (ownersNow: RoundOwner[]) => (
    <IntlTestProvider>
      <RoundProceduresProvider procedures={procedures}>
        <Host ownersNow={ownersNow} />
      </RoundProceduresProvider>
    </IntlTestProvider>
  );
  const rendered = render(tree(initial));
  return {
    // 画面の状態の所有者を差し替える。
    setOwners: (next: RoundOwner[]) => rendered.rerender(tree(next)),
  };
}

const slot = (n: number) => screen.getByTestId(`shooter-slot-${n}`);
const columnTags = () =>
  within(screen.getByTestId("owner-column")).getAllByTestId("owner-tag");
const removeButton = (number: number, name: string) =>
  screen.getByRole("button", {
    name: t("membersRemoveNumber", { number: String(number), name }),
  });
const shareButton = (name: string) =>
  screen.getByRole("button", { name: t("membersShareNamed", { name }) });
const unshareButton = (name: string) =>
  screen.getByRole("button", { name: t("membersUnshareNamed", { name }) });
const memberRows = () =>
  within(screen.getByTestId("member-list")).getAllByRole("listitem");

type User = ReturnType<typeof userEvent.setup>;

// いちばん上のダイアログのbase-uiのBackdrop。実ブラウザで、そのダイアログの外を押したときに押下を受ける。
function topBackdrop() {
  const backdrops = document.querySelectorAll(
    '[role="presentation"][data-open]',
  );
  return backdrops[backdrops.length - 1];
}

// ラウンド共有を開き、一覧の元の取得が出るまで待つ。
async function openShare(user: User) {
  await user.click(screen.getByTestId("round-members-add"));
  await screen.findByTestId("member-list");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RoundMembersDialog", () => {
  describe("開閉と重ね方", () => {
    it("開くと「射手を登録」を示し、ラウンドの内容を取得する", async () => {
      // Given
      const procedures = proceduresWith();

      // When
      renderDialog(procedures);

      // Then
      expect(
        screen.getByRole("dialog", { name: t("membersTitle") }),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(procedures.members.load).toHaveBeenCalledExactlyOnceWith(
          "round-1",
        ),
      );
    });

    it("「追加」で「ラウンド共有」を「射手を登録」に重ねて開き、ラウンド共有自身へフォーカスを移し、戻るも閉じるボタンも置かない", async () => {
      // Given
      const user = userEvent.setup();
      renderDialog(proceduresWith());

      // When
      await user.click(screen.getByTestId("round-members-add"));

      // Then
      const share = await screen.findByRole("dialog", {
        name: t("membersShareTitle"),
      });
      expect(share).toHaveFocus();
      expect(screen.getByTestId("round-members-dialog")).toBeInTheDocument();
      expect(
        within(share).queryByRole("button", { name: t("back") }),
      ).not.toBeInTheDocument();
      expect(
        within(share).queryByRole("button", { name: t("membersClose") }),
      ).not.toBeInTheDocument();
    });

    it("「ラウンド共有」でEscを押すと、ラウンド共有だけを閉じ、「射手を登録」の「追加」へフォーカスを戻す", async () => {
      // Given
      const user = userEvent.setup();
      renderDialog(proceduresWith());
      await openShare(user);

      // When
      await user.keyboard("{Escape}");

      // Then
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: t("membersShareTitle") }),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.getByRole("dialog", { name: t("membersTitle") }),
      ).toBeInTheDocument();
      expect(screen.getByTestId("round-members-add")).toHaveFocus();
    });

    it("「ラウンド共有」の外(射手を登録に重なる背景)を押すと、ラウンド共有だけを閉じる", async () => {
      // Given
      const user = userEvent.setup();
      renderDialog(proceduresWith());
      await openShare(user);

      // When
      await user.click(topBackdrop());

      // Then
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: t("membersShareTitle") }),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.getByRole("dialog", { name: t("membersTitle") }),
      ).toBeInTheDocument();
    });

    it("「射手を登録」を閉じて開き直すと、ラウンドの内容を取得し直し、チームの選択は初めの状態に戻る", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith(loaded(peopleOf(morning, night)));
      renderDialog(procedures);
      await openShare(user);
      await user.click(screen.getByTestId("round-share-team"));
      await user.click(await screen.findByRole("option", { name: "夜練" }));
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: t("membersShareTitle") }),
        ).not.toBeInTheDocument(),
      );
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );

      // When
      await user.click(screen.getByRole("button", { name: "開く" }));
      await openShare(user);

      // Then
      expect(procedures.members.load).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("round-share-team")).toHaveTextContent(
        t("historyFilterNone"),
      );
    });
  });

  describe("射手の表と「共有中」の列", () => {
    it("射手の行は1〜4で、番号を持つ所有者のタグか「未登録」を出し、名前の無い本人は「自分」にする", () => {
      // Given
      const procedures = proceduresWith();

      // When
      renderDialog(procedures);

      // Then
      expect(screen.getAllByTestId(/^shooter-slot-/)).toHaveLength(4);
      expect(within(slot(1)).getByTestId("owner-tag")).toHaveTextContent(
        t("selfName"),
      );
      expect(within(slot(2)).getByTestId("owner-tag")).toHaveTextContent(
        "佐藤",
      );
      for (const empty of [slot(3), slot(4)]) {
        expect(empty).toHaveTextContent(t("membersUnassigned"));
        expect(within(empty).queryByTestId("owner-tag")).toBeNull();
      }
    });

    it("「共有中」の列は所有者の全員を並べ、番号を持つ所有者のタグは読み上げに「射手N」を持つ", () => {
      // Given
      const procedures = proceduresWith();

      // When
      renderDialog(procedures);

      // Then
      const [first, second, third] = columnTags();
      expect(columnTags()).toHaveLength(3);
      expect(first).toHaveAccessibleName(
        new RegExp(`${t("selfName")}.*${t("shooterLabel", { number: "1" })}`),
      );
      expect(second).toHaveAccessibleName(
        new RegExp(`佐藤.*${t("shooterLabel", { number: "2" })}`),
      );
      expect(third).toHaveAccessibleName("鈴木");
    });

    it("行のタグの「×」を押すと、確認なしで番号を外す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith();
      renderDialog(procedures);

      // When
      await user.click(removeButton(2, "佐藤"));

      // Then
      expect(procedures.members.setNumber).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        "user-2",
        null,
      );
    });
  });

  describe("ドラッグ(キーボード)", () => {
    // タグをスペースキーで持ち上げる。移動のキーは、持ち上げた後の次の処理から受け付けられる。
    async function pickUp(user: User, tag: HTMLElement) {
      tag.focus();
      await user.keyboard(" ");
      await waitFor(() => expect(tag).toHaveAttribute("aria-pressed", "true"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    it("「共有中」の列のタグを射手2の行へ置くと、その番号を割り当てる", async () => {
      // Given
      stubTagBoardRects();
      const user = userEvent.setup();
      const procedures = proceduresWith();
      renderDialog(procedures);
      await pickUp(user, columnTags()[2]);

      // When
      await user.keyboard("{ArrowLeft}{ArrowUp} ");

      // Then
      await waitFor(() =>
        expect(procedures.members.setNumber).toHaveBeenCalledExactlyOnceWith(
          "round-1",
          "user-3",
          2,
        ),
      );
    });

    it("射手の行のタグを「共有中」の列へ置くと、番号を外す", async () => {
      // Given
      stubTagBoardRects();
      const user = userEvent.setup();
      const procedures = proceduresWith();
      renderDialog(procedures);
      await pickUp(user, within(slot(2)).getByTestId("owner-tag"));

      // When
      await user.keyboard("{ArrowRight} ");

      // Then
      await waitFor(() =>
        expect(procedures.members.setNumber).toHaveBeenCalledExactlyOnceWith(
          "round-1",
          "user-2",
          null,
        ),
      );
    });

    it("持ち上げたタグを同じ場所へ置くと、番号を変えない", async () => {
      // Given
      stubTagBoardRects();
      const user = userEvent.setup();
      const procedures = proceduresWith();
      renderDialog(procedures);
      const tag = within(slot(2)).getByTestId("owner-tag");
      await pickUp(user, tag);

      // When
      await user.keyboard(" ");

      // Then
      await waitFor(() =>
        expect(tag).not.toHaveAttribute("aria-pressed", "true"),
      );
      expect(procedures.members.setNumber).not.toHaveBeenCalled();
    });

    it("タグを置き先の外で離すと、番号を変えず、取り消したことを読み上げる", async () => {
      // Given
      stubTagBoardRects();
      const procedures = proceduresWith();
      renderDialog(procedures);
      const tag = within(slot(2)).getByTestId("owner-tag");
      const pointer = { isPrimary: true, button: 0, pointerId: 1 };
      // 重ねて描くタグの矩形は、つかんだ(フォーカスのある)タグから決める。
      tag.focus();
      fireEvent.pointerDown(tag, { ...pointer, clientX: 58, clientY: 60 });
      await waitFor(() => expect(tag).toHaveAttribute("aria-pressed", "true"));
      fireEvent.pointerMove(document.body, {
        ...pointer,
        clientX: 600,
        clientY: 600,
      });
      await screen.findByText(t("membersDragOutside", { name: "佐藤" }));

      // When
      fireEvent.pointerUp(document.body, {
        ...pointer,
        clientX: 600,
        clientY: 600,
      });

      // Then
      expect(
        await screen.findByText(t("membersDragCancel", { name: "佐藤" })),
      ).toBeInTheDocument();
      expect(procedures.members.setNumber).not.toHaveBeenCalled();
    });

    it("ドラッグ中のEscは中止だけにし、番号を変えず、ダイアログは開いたままにする", async () => {
      // Given
      stubTagBoardRects();
      const user = userEvent.setup();
      const procedures = proceduresWith();
      renderDialog(procedures);
      const tag = columnTags()[2];
      await pickUp(user, tag);
      await user.keyboard("{ArrowLeft}");

      // When
      await user.keyboard("{Escape}");

      // Then
      await waitFor(() =>
        expect(tag).not.toHaveAttribute("aria-pressed", "true"),
      );
      expect(procedures.members.setNumber).not.toHaveBeenCalled();
      expect(
        screen.getByRole("dialog", { name: t("membersTitle") }),
      ).toBeInTheDocument();
    });
  });

  describe("処理中", () => {
    it("番号の変更の処理中は、変えた後の割り当てを示し、タグと「×」を無効にする", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith();
      procedures.members.setNumber.mockReturnValue(
        new Promise<never>(() => {}),
      );
      renderDialog(procedures);

      // When
      await user.click(removeButton(2, "佐藤"));

      // Then
      expect(slot(2)).toHaveTextContent(t("membersUnassigned"));
      for (const tag of screen.getAllByTestId("owner-tag")) {
        expect(tag).toHaveAttribute("aria-disabled", "true");
      }
      expect(removeButton(1, t("selfName"))).toBeDisabled();
    });

    it("共有の処理中は、「共有」と「共有取消」を無効にしてフォーカスを保ち、チームの選択欄も無効にする", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith(
        loaded(peopleOf(morning, night), ["user-2"]),
      );
      procedures.members.addOwner.mockReturnValue(new Promise<never>(() => {}));
      renderDialog(procedures);
      await openShare(user);

      // When
      await user.click(shareButton("田中"));

      // Then
      expect(shareButton("田中")).toHaveAttribute("aria-disabled", "true");
      expect(shareButton("田中")).toHaveFocus();
      expect(unshareButton("佐藤")).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByTestId("round-share-team")).toBeDisabled();
    });
  });

  describe("ラウンド共有", () => {
    const names = () =>
      memberRows().map((row) => row.querySelector("span")?.textContent);

    it("所属するチームが1つなら最初から選び、そのメンバーを、状態か操作とともに並べる", async () => {
      // Given
      const user = userEvent.setup();
      renderDialog(proceduresWith(loaded(peopleOf(morning), ["user-2"])));

      // When
      await openShare(user);

      // Then
      expect(screen.getByTestId("round-share-team")).toHaveTextContent("朝練");
      expect(names()).toEqual(["わたなべ", "佐藤", "田中"]);
      expect(memberRows()[0]).toHaveTextContent(t("membersShared"));
      expect(unshareButton("佐藤")).toBeEnabled();
      expect(shareButton("田中")).toBeEnabled();
    });

    it("所属するチームが複数なら指定なしにし、全てのチームのメンバーを1回ずつ並べる", async () => {
      // Given
      const user = userEvent.setup();
      renderDialog(proceduresWith(loaded(peopleOf(morning, night))));

      // When
      await openShare(user);

      // Then
      expect(screen.getByTestId("round-share-team")).toHaveTextContent(
        t("historyFilterNone"),
      );
      expect([...names()].sort()).toEqual(
        ["わたなべ", "佐藤", "田中", "高橋"].sort(),
      );
    });

    it("所属するチームが無ければ、選択欄と一覧を出さず、未参加の文言と「チームに参加」のリンクを示す", async () => {
      // Given
      const user = userEvent.setup();
      renderDialog(proceduresWith(loaded(peopleOf())));

      // When
      await user.click(screen.getByTestId("round-members-add"));

      // Then
      expect(await screen.findByText(t("membersNoTeam"))).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: t("membersJoinTeam") }),
      ).toHaveAttribute("href", NEW_TEAM_PATH);
      expect(screen.queryByTestId("round-share-team")).not.toBeInTheDocument();
      expect(screen.queryByTestId("member-list")).not.toBeInTheDocument();
    });

    it("選んだチームは、ラウンド共有を閉じて開き直しても保ち、取得し直さない", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith(loaded(peopleOf(morning, night)));
      renderDialog(procedures);
      await openShare(user);
      await user.click(screen.getByTestId("round-share-team"));
      await user.click(await screen.findByRole("option", { name: "夜練" }));
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: t("membersShareTitle") }),
        ).not.toBeInTheDocument(),
      );

      // When
      await openShare(user);

      // Then
      expect(screen.getByTestId("round-share-team")).toHaveTextContent("夜練");
      expect(names()).toEqual(["わたなべ", "高橋"]);
      expect(procedures.members.load).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["共有", "addOwner", () => shareButton("田中"), "user-4"],
      ["共有取消", "cancelAddition", () => unshareButton("佐藤"), "user-2"],
    ] as const)(
      "「%s」を押すと、確認なしでその操作を呼ぶ",
      async (_name, operation, button, userId) => {
        // Given
        const user = userEvent.setup();
        const procedures = proceduresWith(
          loaded(peopleOf(morning), ["user-2"]),
        );
        renderDialog(procedures);
        await openShare(user);

        // When
        await user.click(button());

        // Then
        expect(procedures.members[operation]).toHaveBeenCalledExactlyOnceWith(
          "round-1",
          userId,
        );
      },
    );

    it("追加の後の結果が追加を取り消せる所有者を持てば、加わった人を「共有取消」にする", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith();
      const adding = Promise.withResolvers<RoundMemberOutcome>();
      procedures.members.addOwner.mockReturnValue(adding.promise);
      const { setOwners } = renderDialog(procedures);
      await openShare(user);
      await user.click(shareButton("田中"));
      setOwners([
        ...owners,
        { user_id: "user-4", shooter_number: null, name: "田中" },
      ]);

      // When
      adding.resolve({ ...done, cancellableIds: ["user-4"] });

      // Then
      await waitFor(() => expect(unshareButton("田中")).toBeEnabled());
    });
  });

  describe("取得の状態", () => {
    it("取得が通信できなければその表示と再試行を出し、再試行で成功すると一覧を出す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith();
      procedures.goOffline();
      procedures.members.load.mockResolvedValueOnce({ status: "offline" });
      renderDialog(procedures);
      await user.click(screen.getByTestId("round-members-add"));
      expect(await screen.findByText(t("fetchOffline"))).toBeInTheDocument();

      // When
      await user.click(screen.getByRole("button", { name: t("fetchRetry") }));

      // Then
      expect(await screen.findByTestId("member-list")).toBeInTheDocument();
    });
  });

  describe("失敗", () => {
    const failedWrite: RoundMemberOutcome = {
      write: { status: "error", reason: "failed" },
      refresh: { status: "ok", data: null },
    };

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
        const procedures = proceduresWith();
        procedures.members.setNumber.mockResolvedValue(failedWrite);
        renderDialog(procedures);
        await user.click(removeButton(2, "佐藤"));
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

    it("追加を取り消せない理由は、重ねたダイアログでなくラウンド共有の下部に出す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith(loaded(peopleOf(morning), ["user-2"]));
      procedures.members.cancelAddition.mockResolvedValue({
        write: { status: "ok", data: { applied: false, reason: "EXPIRED" } },
        refresh: { status: "ok", data: null },
      });
      renderDialog(procedures);
      await openShare(user);

      // When
      await user.click(unshareButton("佐藤"));

      // Then
      const reason = await screen.findByText(t("membersFailure.cancelExpired"));
      expect(reason.closest("[role='dialog']")).toBe(
        screen.getByTestId("round-share-dialog"),
      );
      expect(screen.getAllByRole("dialog")).toHaveLength(2);
    });

    it("追加を取り消せない理由は、ラウンド共有を閉じて開き直すと消えている", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith(loaded(peopleOf(morning), ["user-2"]));
      procedures.members.cancelAddition.mockResolvedValue({
        write: { status: "ok", data: { applied: false, reason: "EXPIRED" } },
        refresh: { status: "ok", data: null },
      });
      renderDialog(procedures);
      await openShare(user);
      await user.click(unshareButton("佐藤"));
      await screen.findByText(t("membersFailure.cancelExpired"));
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: t("membersShareTitle") }),
        ).not.toBeInTheDocument(),
      );

      // When
      await openShare(user);

      // Then
      expect(
        screen.queryByText(t("membersFailure.cancelExpired")),
      ).not.toBeInTheDocument();
    });

    it("ラウンド共有で共有が失敗すると、ラウンド共有に重ねたダイアログに文言を出す", async () => {
      // Given
      const user = userEvent.setup();
      const procedures = proceduresWith();
      procedures.members.addOwner.mockResolvedValue(failedWrite);
      renderDialog(procedures);
      await openShare(user);

      // When
      await user.click(shareButton("田中"));

      // Then
      const message = await screen.findByText(
        t("membersFailure.addOwnerFailed"),
      );
      const notice = message.closest("[role='dialog']");
      expect(notice).not.toBe(screen.getByTestId("round-share-dialog"));
      expect(notice).not.toBe(screen.getByTestId("round-members-dialog"));
      expect(screen.getByTestId("round-share-dialog")).toBeInTheDocument();
    });
  });
});
