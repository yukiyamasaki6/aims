import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FAKE_ORIGIN } from "@/invitation/browser-invitation-test-helpers";
import { createProfileRig } from "@/profile/profile-test-helpers";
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
const queryIssue = () =>
  screen.queryByRole("button", { name: invitationText("issue") });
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

  it("Escで閉じると、閉じる動きを呼ぶ", async () => {
    // Given
    const view = await show({ code: CODE });

    // When
    await userEvent.keyboard("{Escape}");
    await settle();

    // Then
    expect(view.onClose).toHaveBeenCalledOnce();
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

  describe("ユーザー名(招待のダイアログを開く前に決める)", () => {
    const userNameInput = () =>
      screen.getByRole("textbox", { name: profileText("userName") });

    it("名前が未設定なら、招待のダイアログより先に名前の設定を開き、設定すると招待のダイアログへ進み、発行できる", async () => {
      // Given
      const view = await show({ userName: null });
      expect(screen.getByText(t("nameSetupForInvite"))).toBeInTheDocument();
      expect(queryIssue()).toBeNull();
      await userEvent.type(userNameInput(), "鈴木");

      // When
      await press(button(profileText("setupSubmit")));

      // Then
      expect(view.profile.update).toHaveBeenCalledTimes(1);
      expect(view.membership.issueCode).not.toHaveBeenCalled();
      await press(issue());
      expect(view.membership.issueCode).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        86_400,
      );
    });

    it("名前の設定を取り消すと、招待のダイアログは開かず、何も送らない", async () => {
      // Given
      const view = await show({ userName: null });

      // When
      await userEvent.keyboard("{Escape}");
      await settle();

      // Then
      expect(view.onClose).toHaveBeenCalledTimes(1);
      expect(queryIssue()).toBeNull();
      expect(view.membership.issueCode).not.toHaveBeenCalled();
      expect(view.profile.update).not.toHaveBeenCalled();
    });
  });
});
