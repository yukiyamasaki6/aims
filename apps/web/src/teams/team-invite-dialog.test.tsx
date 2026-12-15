import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FAKE_ORIGIN } from "@/invitation/browser-invitation-test-helpers";
import { TeamInviteDialog } from "./team-invite-dialog";
import {
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const t = translatorFor("teams");
const invitationText = translatorFor("invitation");

type Arrange = Parameters<typeof renderWithTeams>[2];

const CODE = "0123456789AB";
const SHOWN = "0123-4567-89AB";

async function show(inviteCode: string | null = CODE, arrange?: Arrange) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  const dialog = (
    <TeamInviteDialog
      teamId={TEAM_ID}
      invite={
        inviteCode === null
          ? null
          : { code: inviteCode, expiresAt: "2099-12-13T02:00:00.000Z" }
      }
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

  it("チームの画面が読み込んだコードを表示する", async () => {
    // Given

    // When
    await show();

    // Then
    expect(queryCode()).toHaveTextContent(SHOWN);
  });

  it("ユーザー名を読まずに1回発行し、応答のコードを表示して、呼び出し側へ知らせる", async () => {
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
    expect(rig.onChanged).toHaveBeenCalledTimes(1);
    expect(rig.reads.userName).not.toHaveBeenCalled();
  });

  it.each([
    ["hour", 3600],
    ["day", 86_400],
    ["week", 604_800],
    ["month", 2_592_000],
    ["unlimited", null],
  ] as const)(
    "有効期間「%s」を選んで発行すると、%s秒(無期限はnull)で発行する",
    async (id, seconds) => {
      // Given
      const rig = await show(null);

      // When
      await userEvent.click(
        screen.getByRole("combobox", { name: invitationText("periodLabel") }),
      );
      await userEvent.click(
        await screen.findByRole("option", {
          name: invitationText(`period.${id}`),
        }),
      );
      await press(issue());

      // Then
      expect(rig.writes.issue_team_invite_code).toHaveBeenCalledExactlyOnceWith(
        {
          p_team_id: TEAM_ID,
          p_valid_seconds: seconds,
        },
      );
    },
  );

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
    expect(rig.onChanged).toHaveBeenCalledTimes(1);
  });
});
