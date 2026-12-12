import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FAKE_ORIGIN } from "@/invitation/browser-invitation-test-helpers";
import { TeamInviteDialog } from "./team-invite-dialog";
import {
  FAILED,
  offlineReply,
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const t = translatorFor("teams");
const sharedText = translatorFor("shared");
const invitationText = translatorFor("invitation");

type Arrange = Parameters<typeof renderWithTeams>[2];

const CODE = "0123456789AB";
const _SHOWN = "0123-4567-89AB";

async function show(inviteCode: string | null = CODE, arrange?: Arrange) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  const dialog = (
    <TeamInviteDialog
      teamId={TEAM_ID}
      onChanged={onChanged}
      onClose={onClose}
    />
  );
  const rig = renderWithTeams(
    dialog,
    { teams: [teamWith("admin", { inviteCode })] },
    arrange,
  );
  await settle();
  return {
    ...rig,
    onChanged,
    close: () => rig.update(null),
    open: async () => {
      rig.update(dialog);
      await settle();
    },
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const issue = () => button(invitationText("issue"));
const invalidate = () => button(invitationText("invalidate"));
const queryCode = () => screen.queryByTestId("invite-code");
const press = async (target: HTMLElement) => {
  await userEvent.click(target);
  await settle();
};

describe("TeamInviteDialog", () => {
  it("メンバー同士の閲覧を示して対象の名前は出さず、リンクはチームの参加の画面の招待である", async () => {
    // Given
    const rig = await show();

    // When
    await press(button(invitationText("shareLink")));

    // Then
    expect(
      screen.getByRole("dialog", { name: t("invite") }),
    ).not.toHaveTextContent("朝練");
    for (const line of t("inviteNote").split("\n")) {
      expect(screen.getByText(line)).toBeInTheDocument();
    }
    expect(rig.browser.share).toHaveBeenCalledExactlyOnceWith({
      text: t("inviteShareText"),
      url: `${FAKE_ORIGIN}/teams/join?invite=${CODE}`,
    });
  });

  it("開き直すたびに、サーバーの最新の招待コードを読む", async () => {
    // Given
    const rig = await show();
    rig.close();
    // 別の端末で無効化して、発行し直した。
    await rig.writes.issue_team_invite_code({
      p_team_id: TEAM_ID,
      p_valid_seconds: 604_800,
    });

    // When
    await rig.open();

    // Then
    expect(rig.reads.team).toHaveBeenCalledTimes(2);
    expect(queryCode()).toHaveTextContent("NEWC-ODE1-2345");
  });

  it("ユーザー名を読まずに1回発行し、応答のコードを読み直さずに表示して、呼び出し側へ知らせる", async () => {
    // Given
    const rig = await show(null);

    // When
    await press(issue());

    // Then
    expect(rig.writes.issue_team_invite_code).toHaveBeenCalledExactlyOnceWith({
      p_team_id: TEAM_ID,
      p_valid_seconds: 604_800,
    });
    expect(queryCode()).toHaveTextContent("NEWC-ODE1-2345");
    expect(rig.reads.team).toHaveBeenCalledTimes(1);
    expect(rig.onChanged).toHaveBeenCalledTimes(1);
    expect(rig.reads.userName).not.toHaveBeenCalled();
  });

  it("無効化すると1回送り、コードを消して発行の前の状態にする", async () => {
    // Given
    const rig = await show();

    // When
    await press(invalidate());

    // Then
    expect(rig.writes.delete_team_invite_code).toHaveBeenCalledExactlyOnceWith({
      p_team_id: TEAM_ID,
    });
    expect(queryCode()).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(issue()).toBeEnabled();
    expect(rig.reads.team).toHaveBeenCalledTimes(1);
    expect(rig.onChanged).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["発行", null, "issue_team_invite_code", "issueFailed"],
    ["無効化", CODE, "delete_team_invite_code", "invalidateFailed"],
  ] as const)(
    "%sに失敗すると、理由を示し、読み直さず、表示を変えない",
    async (_name, inviteCode, method, operation) => {
      // Given
      const rig = await show(inviteCode, ({ writes }) => {
        writes[method].mockResolvedValue(FAILED);
      });

      // When
      await press(inviteCode === null ? issue() : invalidate());

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        invitationText(operation),
      );
      expect(rig.reads.team).toHaveBeenCalledTimes(1);
      expect(queryCode() !== null).toBe(inviteCode !== null);
    },
  );

  it("通信できず送れなかったら、理由を示し、読み直さない", async () => {
    // Given
    const rig = await show(null, ({ writes, connectivity }) => {
      writes.issue_team_invite_code.mockImplementation(
        offlineReply(connectivity),
      );
    });

    // When
    await press(issue());

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(sharedText("offline"));
    expect(rig.reads.team).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["発行", null, "issue_team_invite_code", issue],
    ["無効化", CODE, "delete_team_invite_code", invalidate],
  ] as const)(
    "%sの応答を待つ間は押せず、送るのは1回である",
    async (_name, inviteCode, method, target) => {
      // Given
      const rig = await show(inviteCode, ({ writes }) => {
        writes[method].mockReturnValue(new Promise<never>(() => {}));
      });
      await press(target());

      // When
      await press(target());

      // Then
      expect(target()).toBeDisabled();
      expect(rig.writes[method]).toHaveBeenCalledTimes(1);
    },
  );
});
