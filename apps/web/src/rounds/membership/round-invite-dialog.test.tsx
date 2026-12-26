import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FAKE_ORIGIN } from "@/invitation/browser-invitation-test-helpers";
import {
  createProfileRig,
  PROFILE_FAILED,
} from "@/profile/profile-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createFakeMembership,
  renderWithMembership,
} from "./membership-test-helpers";
import { RoundInviteDialog } from "./round-invite-dialog";

const t = translatorFor("rounds");
const profileText = translatorFor("profile");
const invitationText = translatorFor("invitation");

const CODE = "0123456789AB";
const SHOWN = "0123-4567-89AB";
const EXPIRES_AT = "2099-12-13T02:00:00.000Z";
const inviteOf = (code: string) => ({ code, expiresAt: EXPIRES_AT });

beforeEach(async () => {
  await resetIndexedDb();
});

type Membership = ReturnType<typeof createFakeMembership>;
type Profile = ReturnType<typeof createProfileRig>;

const settle = () => act(async () => {});

async function show(
  options: {
    code?: string | null;
    userName?: string | null;
    arrange?: (membership: Membership, profile: Profile) => void;
  } = {},
) {
  const membership = createFakeMembership();
  const profile = createProfileRig(
    options.userName === undefined ? "佐藤" : options.userName,
  );
  options.arrange?.(membership, profile);
  const onClose = vi.fn();
  const invite = options.code ? inviteOf(options.code) : null;
  const dialog = (
    <RoundInviteDialog roundId="round-1" invite={invite} onClose={onClose} />
  );
  const view = await renderWithMembership(dialog, membership, profile);
  await settle();
  return {
    ...view,
    membership,
    profile,
    onClose,
    close: () => view.rerenderWith(null),
    open: async () => {
      view.rerenderWith(dialog);
      await settle();
    },
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const issue = () => button(invitationText("issue"));
const invalidate = () => button(invitationText("invalidate"));
const queryCode = () => screen.queryByTestId("invite-code");
async function press(target: HTMLElement) {
  await userEvent.click(target);
  await settle();
}

describe("RoundInviteDialog", () => {
  it("編集の権限とチームへの閲覧の波及を示して対象の名前は出さず、リンクはラウンドの参加の画面の招待である", async () => {
    // Given
    const view = await show({ code: CODE });

    // When
    await press(button(invitationText("shareLink")));

    // Then
    expect(
      screen.getByRole("dialog", { name: t("invite") }),
    ).not.toHaveTextContent("秋の記録会");
    for (const line of t("inviteNote").split("\n")) {
      expect(screen.getByText(line)).toBeInTheDocument();
    }
    expect(view.browser.share).toHaveBeenCalledExactlyOnceWith({
      text: t("inviteShareText"),
      url: `${FAKE_ORIGIN}/rounds/join?invite=${CODE}`,
    });
  });

  it("端末の写しのコードを、読み込みを待たずに表示し、開いたときにラウンドを裏で取り直す", async () => {
    // Given
    const membership = createFakeMembership();

    // When
    await renderWithMembership(
      <RoundInviteDialog
        roundId="round-1"
        invite={inviteOf(CODE)}
        onClose={vi.fn()}
      />,
      membership,
    );
    await settle();

    // Then
    expect(queryCode()).toHaveTextContent(SHOWN);
    expect(membership.load).toHaveBeenCalledExactlyOnceWith("round-1");
  });

  it("通信できない間は取り直さず、復帰したときに取り直す。表示は端末の値のまま", async () => {
    // Given
    const membership = createFakeMembership();
    membership.connectivity.goOffline();

    // When
    await renderWithMembership(
      <RoundInviteDialog
        roundId="round-1"
        invite={inviteOf(CODE)}
        onClose={vi.fn()}
      />,
      membership,
    );
    await settle();

    // Then
    expect(queryCode()).toHaveTextContent(SHOWN);
    expect(membership.load).not.toHaveBeenCalled();

    // When
    await act(async () => membership.connectivity.goOnline());

    // Then
    expect(membership.load).toHaveBeenCalledExactlyOnceWith("round-1");
  });

  it("発行すると、返ったコードを表示し、ラウンドを裏で取り直す", async () => {
    // Given
    const view = await show();
    view.membership.load.mockClear();

    // When
    await press(issue());

    // Then
    expect(view.membership.load).toHaveBeenCalledExactlyOnceWith("round-1");
    expect(view.membership.issueCode).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      86_400,
    );
    expect(queryCode()).toHaveTextContent(SHOWN);
  });

  it("有効期間の選択肢は、1時間・24時間・7日間・30日間で、無期限を含まず、最初は24時間を選んでいる", async () => {
    // Given
    const view = await show();
    const select = screen.getByRole("combobox", {
      name: invitationText("periodLabel"),
    });

    // When
    await userEvent.click(select);

    // Then
    expect(select).toHaveTextContent(invitationText("period.day"));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      invitationText("period.hour"),
      invitationText("period.day"),
      invitationText("period.week"),
      invitationText("period.month"),
    ]);
    expect(view.membership.issueCode).not.toHaveBeenCalled();
  });

  it.each([
    ["hour", 3600],
    ["day", 86_400],
    ["week", 604_800],
    ["month", 2_592_000],
  ] as const)(
    "有効期間に%sを選んで発行すると、%s秒で発行する",
    async (id, seconds) => {
      // Given
      const view = await show();
      await userEvent.click(
        screen.getByRole("combobox", { name: invitationText("periodLabel") }),
      );
      await userEvent.click(
        await screen.findByRole("option", {
          name: invitationText(`period.${id}`),
        }),
      );

      // When
      await press(issue());

      // Then
      expect(view.membership.issueCode).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        seconds,
      );
    },
  );

  it("表示中のコードで無効化し、発行の前の状態にして、ラウンドを裏で取り直す", async () => {
    // Given
    const view = await show({ code: CODE });
    view.membership.load.mockClear();

    // When
    await press(invalidate());

    // Then
    expect(view.membership.load).toHaveBeenCalledExactlyOnceWith("round-1");
    expect(view.membership.deleteCode).toHaveBeenCalledExactlyOnceWith(
      "round-1",
    );
    expect(queryCode()).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(issue()).toBeEnabled();
  });

  describe("ユーザー名(発行を押したときに決める)", () => {
    const sharedText = translatorFor("shared");
    const queryNameSetup = () =>
      screen.queryByRole("dialog", { name: profileText("setupTitle") });
    const setupSubmit = () => button("設定して発行");
    // 名前の設定の後ろの発行のボタン(支援技術から隠れる)。
    const hiddenIssue = () =>
      screen.getByRole("button", {
        name: invitationText("issue"),
        hidden: true,
      });
    const periodSelect = () =>
      screen.getByRole("combobox", { name: invitationText("periodLabel") });
    // 名前の設定の背景は、招待のダイアログの背景の後に描かれる。
    const nameBackdrop = () =>
      [...document.querySelectorAll('[role="presentation"][data-open]')].at(
        -1,
      ) as Element;

    async function decideName() {
      await userEvent.type(
        screen.getByRole("textbox", { name: profileText("userName") }),
        "鈴木",
      );
      await press(setupSubmit());
    }

    async function chooseWeek() {
      await userEvent.click(periodSelect());
      await userEvent.click(
        await screen.findByRole("option", {
          name: invitationText("period.week"),
        }),
      );
    }

    it.each([
      ["コードが無ければ、有効期間と発行", null],
      ["コードがあれば、コード", CODE],
    ])(
      "未設定で開くと、名前の読み込みを待たず読まず求めずに、%sを出し、写しを取り直す",
      async (_name, code) => {
        // Given
        const arrange = (_membership: Membership, profile: Profile) => {
          profile.select.mockReturnValue(new Promise<never>(() => {}));
        };

        // When
        const view = await show({ code, userName: null, arrange });

        // Then
        if (code === null) {
          expect(periodSelect()).toBeEnabled();
          expect(issue()).toBeEnabled();
        } else {
          expect(queryCode()).toHaveTextContent(SHOWN);
        }
        expect(view.profile.select).not.toHaveBeenCalled();
        expect(queryNameSetup()).toBeNull();
        expect(view.membership.load).toHaveBeenCalledExactlyOnceWith("round-1");
      },
    );

    it("未設定で発行を押すと、理由を示して名前の設定を出し、発行せず、発行を押せない", async () => {
      // Given
      const view = await show({ userName: null });

      // When
      await press(issue());

      // Then
      expect(queryNameSetup()).toHaveTextContent(t("nameSetupForInvite"));
      expect(hiddenIssue()).toBeDisabled();
      expect(view.membership.issueCode).not.toHaveBeenCalled();
    });

    it("「設定して発行」で、もう一度押さずに、選んだ期間で1回発行してコードを出す", async () => {
      // Given
      const view = await show({ userName: null });
      await chooseWeek();
      await press(issue());

      // When
      await decideName();

      // Then
      expect(view.membership.issueCode).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        604_800,
      );
      expect(queryCode()).toHaveTextContent(SHOWN);
      expect(queryNameSetup()).toBeNull();
    });

    it.each([
      ["Esc", () => userEvent.keyboard("{Escape}")],
      ["背景", () => userEvent.click(nameBackdrop())],
    ])(
      "名前の設定を%sで閉じると、招待のダイアログと選んだ期間は残り、発行せず失敗を出さず、もう一度押すと再び求める",
      async (_name, close) => {
        // Given
        const view = await show({ userName: null });
        await chooseWeek();
        await press(issue());

        // When
        await close();
        await settle();

        // Then
        expect(queryNameSetup()).toBeNull();
        expect(view.onClose).not.toHaveBeenCalled();
        expect(periodSelect()).toHaveTextContent(invitationText("period.week"));
        expect(screen.queryByRole("alert")).toBeNull();
        expect(view.membership.issueCode).not.toHaveBeenCalled();
        await press(issue());
        expect(queryNameSetup()).not.toBeNull();
      },
    );

    it("名前の保存に失敗したら発行せず、ダイアログの中でやり直すと発行する", async () => {
      // Given
      const view = await show({
        userName: null,
        arrange: (_membership, profile) => {
          profile.update.mockResolvedValueOnce(PROFILE_FAILED as never);
        },
      });
      await press(issue());
      await decideName();
      expect(queryNameSetup()).not.toBeNull();
      expect(view.membership.issueCode).not.toHaveBeenCalled();

      // When
      await press(setupSubmit());

      // Then
      expect(view.membership.issueCode).toHaveBeenCalledTimes(1);
    });

    it("名前を決めた後の発行が失敗すると、理由を示し、もう一度押すと名前を求めずに発行する", async () => {
      // Given
      const view = await show({
        userName: null,
        arrange: (membership) => {
          membership.issueCode.mockResolvedValueOnce({ status: "error" });
        },
      });
      await press(issue());
      await decideName();
      expect(screen.getByRole("alert")).toHaveTextContent(
        invitationText("issueFailed"),
      );

      // When
      await press(issue());

      // Then
      expect(queryNameSetup()).toBeNull();
      expect(view.profile.update).toHaveBeenCalledTimes(1);
      expect(view.membership.issueCode).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["offline", sharedText("offline")],
      ["error", invitationText("issueFailed")],
    ] as const)(
      "名前の読み込みが%sなら、発行せず、理由を出す",
      async (status, message) => {
        // Given
        const view = await show({
          userName: null,
          arrange: (_membership, profile) => {
            if (status === "offline") {
              profile.select.mockImplementation(profile.offlineReply as never);
            } else {
              profile.select.mockResolvedValue(PROFILE_FAILED as never);
            }
          },
        });

        // When
        await press(issue());

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(message);
        expect(queryNameSetup()).toBeNull();
        expect(view.membership.issueCode).not.toHaveBeenCalled();
      },
    );

    it("名前の保存中に画面を外すと、後から保存が成功しても発行しない", async () => {
      // Given
      const reply = Promise.withResolvers<never>();
      const view = await show({
        userName: null,
        arrange: (_membership, profile) => {
          profile.update.mockReturnValue(reply.promise);
        },
      });
      await press(issue());
      await decideName();

      // When
      view.close();
      await act(async () =>
        reply.resolve({ data: null, error: null, status: 200 } as never),
      );

      // Then
      expect(view.membership.issueCode).not.toHaveBeenCalled();
    });

    it("未設定でも、無効化は名前を読まず求めずに行う", async () => {
      // Given
      const view = await show({ code: CODE, userName: null });

      // When
      await press(invalidate());

      // Then
      expect(queryNameSetup()).toBeNull();
      expect(view.profile.select).not.toHaveBeenCalled();
      expect(view.membership.deleteCode).toHaveBeenCalledExactlyOnceWith(
        "round-1",
      );
    });
  });
});
