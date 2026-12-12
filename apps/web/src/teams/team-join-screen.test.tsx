import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FETCH_TIMEOUT_MS } from "@/action";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { TeamJoinScreen } from "./team-join-screen";
import {
  FAILED,
  offlineReply,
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
const sharedText = translatorFor("shared");
const profileText = translatorFor("profile");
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
const userNameInput = () =>
  screen.getByRole("textbox", { name: profileText("userName") });
const queryUnmatched = () => screen.queryByText(invitationText("unmatched"));

async function press(target: HTMLElement) {
  await userEvent.click(target);
  await settle();
}

async function setName(name: string) {
  if (name !== "") await userEvent.type(userNameInput(), name);
  await press(screen.getByRole("button", { name: profileText("setupSubmit") }));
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
    expect(rig.follow).toHaveBeenCalledExactlyOnceWith(
      `/teams/${TEAM_ID}`,
      true,
    );
    expect(rig.reads.team).not.toHaveBeenCalled();
  });

  it("URLの招待コードは、正規化して照会し、参加する", async () => {
    // Given
    nav.search = "invite=abcd-oil1-efgh";
    const rig = await show();

    // When
    await press(joinButton());

    // Then
    expect(rig.reads.lookup_team_invite).toHaveBeenCalledExactlyOnceWith({
      p_invite_code: CODE,
    });
    expect(rig.writes.join_team).toHaveBeenCalledExactlyOnceWith({
      p_invite_code: CODE,
    });
  });

  it.each([
    ["招待の指定が無い", ""],
    ["一致しないコード", "invite=ZZZZZZZZZZZZ"],
    ["空白だけ", "invite=%20%20%20"],
    ["ハイフンだけ", "invite=---"],
  ])(
    "%sなら、開いた時点で招待が使えないことを示し、一覧への戻り先を出して「参加」を出さない",
    async (_name, search) => {
      // Given
      nav.search = search;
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
    },
  );

  it("確認の後に招待が無効になっていたら、使えない表示にして移らない", async () => {
    // Given
    const rig = await show();
    await rig.writes.delete_team_invite_code({ p_team_id: TEAM_ID });

    // When
    await press(joinButton());

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(
      invitationText("unmatched"),
    );
    expect(queryJoin()).toBeNull();
    expect(rig.follow).not.toHaveBeenCalled();
  });

  it("参加が時間切れになったら、参加の失敗の文言を示し、送り直さず、押し直せる", async () => {
    // Given
    const rig = await show({}, ({ writes }) => {
      writes.join_team.mockReturnValue(new Promise<never>(() => {}));
    });
    await press(joinButton());

    // When
    await act(async () => rig.clock.advance(FETCH_TIMEOUT_MS));
    await settle();

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(
      invitationText("joinFailed"),
    );
    expect(joinButton()).toBeEnabled();
    expect(rig.writes.join_team).toHaveBeenCalledTimes(1);
    expect(rig.follow).not.toHaveBeenCalled();
  });

  describe("ユーザー名が未設定", () => {
    it.each([
      ["有効なコード", `invite=${CODE}`],
      ["無効なコード", "invite=ZZZZZZZZZZZZ"],
    ])(
      "%sでも、名前の設定を先に出し、照会せず、招待の先も使えない表示も出さない",
      async (_name, search) => {
        // Given
        nav.search = search;

        // When
        const rig = await show({ userName: null });

        // Then
        expect(screen.getByText(t("nameSetupForJoin"))).toBeInTheDocument();
        expect(userNameInput()).toHaveValue("");
        expect(rig.reads.lookup_team_invite).not.toHaveBeenCalled();
        expect(screen.queryByText("朝練")).toBeNull();
        expect(queryUnmatched()).toBeNull();
        expect(queryJoin()).toBeNull();
      },
    );

    it.each([
      ["有効なコード", `invite=${CODE}`, true],
      ["無効なコード", "invite=ZZZZZZZZZZZZ", false],
    ])(
      "%sは、設定に成功した後に照会して結果を出し、自動では参加しない",
      async (_name, search, usable) => {
        // Given
        nav.search = search;
        const rig = await show({ userName: null });

        // When
        await setName("佐藤");

        // Then
        expect(rig.reads.lookup_team_invite).toHaveBeenCalledTimes(1);
        expect(queryJoin() !== null).toBe(usable);
        expect(queryUnmatched() === null).toBe(usable);
        expect(rig.writes.join_team).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["空白だけの名前", "   "],
      ["保存の失敗", "佐藤"],
    ])("%sでは、名前の設定に留まり、照会しない", async (_name, value) => {
      // Given
      const rig = await show({ userName: null }, ({ writes }) => {
        writes.updateUserName.mockResolvedValue(FAILED);
      });

      // When
      await setName(value);

      // Then
      expect(userNameInput()).toHaveValue(value);
      expect(rig.reads.lookup_team_invite).not.toHaveBeenCalled();
      expect(queryJoin()).toBeNull();
    });

    it("ヘッダーの戻るは、照会も参加もせず、チームの一覧へ移る", async () => {
      // Given
      const rig = await show({ userName: null });

      // When
      await press(screen.getByRole("link", { name: t("back") }));

      // Then
      expect(rig.follow).toHaveBeenCalledExactlyOnceWith("/teams", false);
      expect(rig.reads.lookup_team_invite).not.toHaveBeenCalled();
      expect(rig.writeCount()).toBe(0);
    });
  });

  it.each([
    ["error", "fetchFailed", "佐藤"],
    ["offline", "offline", null],
  ] as const)(
    "ユーザー名の読み取りが%sなら、失敗と再試行を出して照会せず、読めた後は名前の有無に応じて進む",
    async (status, message, userName) => {
      // Given
      const rig = await show({ userName }, ({ reads, connectivity }) => {
        if (status === "error") reads.userName.mockResolvedValueOnce(FAILED);
        else {
          reads.userName.mockImplementationOnce(offlineReply(connectivity));
        }
      });
      expect(screen.getByText(sharedText(message))).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(rig.reads.lookup_team_invite).not.toHaveBeenCalled();

      // When
      if (status === "offline") {
        await act(async () => rig.connectivity.goOnline());
        await settle();
      } else {
        await press(
          screen.getByRole("button", { name: sharedText("fetchRetry") }),
        );
      }

      // Then
      expect(screen.queryByRole("textbox") !== null).toBe(userName === null);
      expect(queryJoin() !== null).toBe(userName !== null);
    },
  );
});
