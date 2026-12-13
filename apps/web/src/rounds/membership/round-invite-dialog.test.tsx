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
const sharedText = translatorFor("shared");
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

  it("端末の写しのコードを、読み込みを待たずに表示し、開いたときにラウンドを裏で取り直す", async () => {
    // Given
    const membership = createFakeMembership();
    membership.load.mockReturnValue(new Promise<never>(() => {}));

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

  it("期限が過ぎた端末のコードは表示せず、発行を出す", async () => {
    // Given
    const membership = createFakeMembership();

    // When
    await renderWithMembership(
      <RoundInviteDialog
        roundId="round-1"
        invite={{ code: CODE, expiresAt: "2020-01-01T00:00:00.000Z" }}
        onClose={vi.fn()}
      />,
      membership,
    );
    await settle();

    // Then
    expect(queryCode()).toBeNull();
    expect(issue()).toBeEnabled();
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

  it("発行が失敗(所有者でない、サーバーにないラウンドを含む)したら、共通の失敗の文言を示す", async () => {
    // Given
    await show({
      arrange: (membership) => {
        membership.issueCode.mockResolvedValue({ status: "error" });
      },
    });

    // When
    await press(issue());

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(
      invitationText("issueFailed"),
    );
  });

  it("無効化に失敗すると、共通の失敗の文言を示し、発行済みのまま、取り直さずに同じ操作を再試行できる", async () => {
    // Given
    const view = await show({
      code: CODE,
      arrange: (membership) => {
        membership.deleteCode.mockResolvedValue({ status: "error" });
      },
    });

    // When
    await press(invalidate());

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(
      invitationText("invalidateFailed"),
    );
    expect(queryCode()).toHaveTextContent(SHOWN);
    expect(invalidate()).toBeEnabled();
    expect(view.membership.load).toHaveBeenCalledTimes(1);
  });

  it("通信できず送れなかったら、案内を示して表示を保つ", async () => {
    // Given
    await show({
      arrange: (membership) => {
        membership.issueCode.mockResolvedValue({ status: "offline" });
      },
    });

    // When
    await press(issue());

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(sharedText("offline"));
    expect(issue()).toBeEnabled();
  });

  it.each([
    ["発行", null, "issueCode", issue],
    ["無効化", CODE, "deleteCode", invalidate],
  ] as const)(
    "%sの応答を待つ間は押せず、送るのは1回である",
    async (_name, code, method, target) => {
      // Given
      const view = await show({
        code,
        arrange: (membership) => {
          membership[method].mockReturnValue(new Promise<never>(() => {}));
        },
      });
      await press(target());

      // When
      await press(target());

      // Then
      expect(target()).toBeDisabled();
      expect(view.membership[method]).toHaveBeenCalledTimes(1);
    },
  );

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

    it("名前の読み取りの間は、何も出さない", async () => {
      // Given

      // When
      const view = await show({
        code: CODE,
        arrange: (_membership, profile) => {
          profile.select.mockReturnValue(new Promise<never>(() => {}));
        },
      });

      // Then
      expect(queryIssue()).toBeNull();
      expect(queryCode()).toBeNull();
      expect(view.membership.issueCode).not.toHaveBeenCalled();
    });

    it("名前を読めなければ、招待のダイアログの代わりに再試行を出し、読めると招待のダイアログへ進む", async () => {
      // Given
      const view = await show({
        arrange: (_membership, profile) => {
          profile.select.mockResolvedValueOnce(PROFILE_FAILED as never);
        },
      });
      expect(queryIssue()).toBeNull();

      // When
      await press(button(sharedText("fetchRetry")));

      // Then
      expect(issue()).toBeEnabled();
      expect(view.membership.issueCode).not.toHaveBeenCalled();
    });
  });
});
