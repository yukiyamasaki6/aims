import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { TeamJoinScreen } from "./team-join-screen";
import {
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const t = translatorFor("teams");
const invitationText = translatorFor("invitation");

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

const CODE = "ABCD0111EFGH";
// 招待コードを持つ、ほかの利用者のチーム。
const invited = teamWith("admin", {
  inviteCode: CODE,
  members: [{ userId: "user-2", name: "鈴木", role: "admin" }],
});

beforeEach(() => {
  nav.search = `invite=${CODE}`;
});

async function show(options: Options = {}, arrange?: Arrange) {
  const rig = renderWithTeams(
    <TeamJoinScreen />,
    { teams: [invited], ...options },
    arrange,
  );
  await settle();
  return rig;
}

const joinButton = () =>
  screen.getByRole("button", { name: invitationText("join") });
const queryJoin = () =>
  screen.queryByRole("button", { name: invitationText("join") });

async function press(target: HTMLElement) {
  await userEvent.click(target);
  await settle();
}

describe("TeamJoinScreen", () => {
  it("チームの名前と閲覧の影響を示して「参加」を出し、押すまで参加しない", async () => {
    // Given

    // When
    const rig = await show();

    // Then
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      t("joinTeam"),
    );
    expect(screen.getByText("朝練")).toBeInTheDocument();
    expect(screen.getByText(t("joinTargetAdmins"))).toBeInTheDocument();
    expect(screen.getByText("鈴木")).toBeInTheDocument();
    expect(screen.getByText(t("members"))).toBeInTheDocument();
    expect(
      screen.getByText(t("memberCount", { count: "1" })),
    ).toBeInTheDocument();
    expect(screen.getByText(t("joinNote"))).toBeInTheDocument();
    expect(joinButton()).toBeEnabled();
    expect(rig.writes.join_team).not.toHaveBeenCalled();
  });

  it("管理者が複数なら、管理者の名前を「、」で区切って示す", async () => {
    // Given
    const team = teamWith("admin", {
      inviteCode: CODE,
      members: [
        { userId: "user-2", name: "鈴木", role: "admin" },
        { userId: "user-4", name: "高橋", role: "admin" },
        { userId: "user-5", name: "田中", role: "member" },
      ],
    });

    // When
    await show({ teams: [team] });

    // Then
    expect(screen.getByText("鈴木、高橋")).toBeInTheDocument();
    expect(
      screen.getByText(t("memberCount", { count: "3" })),
    ).toBeInTheDocument();
  });

  it("「参加」で参加し、参加の画面を置き換えてチームの画面へ移り、チームは読まない", async () => {
    // Given
    const rig = await show();

    // When
    await press(joinButton());

    // Then
    expect(rig.writes.join_team).toHaveBeenCalledExactlyOnceWith({
      p_invite_code: CODE,
    });
    expect(rig.browser.navigation.replace).toHaveBeenCalledExactlyOnceWith(
      `/teams/${TEAM_ID}`,
    );
    expect(rig.reads.team).not.toHaveBeenCalled();
  });

  it("一致しないコードなら、開いた時点で招待が使えないことを示し、一覧への戻り先を出して「参加」を出さない", async () => {
    // Given
    nav.search = "invite=ZZZZZZZZZZZZ";
    const rig = await show();
    expect(screen.getByRole("alert")).toHaveTextContent(
      invitationText("unmatched"),
    );
    expect(queryJoin()).toBeNull();
    expect(screen.queryByText("朝練")).toBeNull();

    // When
    await press(screen.getByRole("link", { name: t("toList") }));

    // Then
    expect(rig.follow).toHaveBeenCalledExactlyOnceWith("/teams", false);
    expect(rig.writes.join_team).not.toHaveBeenCalled();
  });

  it("ヘッダーの戻るは、参加せず、チームの一覧へ移る", async () => {
    // Given
    const rig = await show();

    // When
    await press(screen.getByRole("link", { name: t("back") }));

    // Then
    expect(rig.follow).toHaveBeenCalledExactlyOnceWith("/teams", false);
    expect(rig.writeCount()).toBe(0);
  });
});
