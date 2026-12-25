import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { TeamsScreen } from "./teams-screen";
import {
  FAILED,
  offlineReply,
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({ pathname: "/teams" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

const t = translatorFor("teams");
const profileText = translatorFor("profile");
const invitationText = translatorFor("invitation");
const sharedText = translatorFor("shared");

afterEach(() => {
  vi.restoreAllMocks();
});

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

async function show(options: Options = {}, arrange?: Arrange) {
  const rig = renderWithTeams(<TeamsScreen />, options, arrange);
  await settle();
  return rig;
}

// 応答を返さない問い合わせ。
const pending = () => new Promise<never>(() => {});

const teamsPending: Arrange = ({ reads }) => {
  reads.teams.mockReturnValue(pending());
};

// 右下の操作。一覧の状態によらず出る。
const joinAction = () => screen.getByRole("button", { name: t("joinTeam") });
const createAction = () =>
  screen.getByRole("button", { name: t("createTeam") });
const retry = () =>
  screen.getByRole("button", { name: sharedText("fetchRetry") });

describe("TeamsScreen", () => {
  describe("読み込み", () => {
    it("チームの一覧の読み込みの間は、見出しを先に出し、チームの行の場所だけを読み込み中の表示にして、参加と作成の操作も出す", async () => {
      // Given

      // When
      await show({}, teamsPending);

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("title"),
      );
      expect(
        screen.getByRole("heading", { name: t("joinedTeamsHeading") }),
      ).toBeVisible();
      expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
      expect(screen.queryByRole("link")).toBeNull();
      expect(joinAction()).toBeEnabled();
      expect(createAction()).toBeEnabled();
    });

    it.each([
      ["ユーザー名を決めている", "佐藤"],
      ["ユーザー名が未設定", null],
    ])(
      "%s利用者でも、一覧にユーザー名の見出し・名前のボタン・入力欄を出さず、名前を読まない",
      async (_name, userName) => {
        // Given
        // When
        const rig = await show({ userName, teams: [teamWith("admin")] });

        // Then
        expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
        expect(
          screen.queryByRole("heading", { name: profileText("userName") }),
        ).toBeNull();
        expect(screen.queryByRole("textbox")).toBeNull();
        expect(
          screen.queryByRole("button", {
            name: profileText("userNamePlaceholder"),
          }),
        ).toBeNull();
        expect(screen.queryByText("佐藤")).toBeNull();
        expect(rig.reads.userName).not.toHaveBeenCalled();
      },
    );

    it("読み込めたら、チームを、チームの名前だけを持つ行として出す", async () => {
      // Given
      const teams = [
        teamWith("admin", { id: "team-evening", name: "ゆうれん" }),
        teamWith("member", { id: TEAM_ID, name: "あされん" }),
      ];

      // When
      await show({ teams });

      // Then
      const rows = screen.getAllByRole("link");
      expect(rows.map((link) => link.textContent).sort()).toEqual([
        "あされん",
        "ゆうれん",
      ]);
      expect(screen.queryByText(t("noTeams"))).toBeNull();
    });

    it("参加中のチームがなければ、「参加中のチームはありません」を出す", async () => {
      // Given
      const none = { teams: [] };

      // When
      await show(none);

      // Then
      expect(screen.getByText(t("noTeams"))).toBeInTheDocument();
      expect(screen.queryByRole("link")).toBeNull();
    });

    it("チームの一覧の取得に失敗したら、一覧の区画に「読み込みに失敗しました。」と再試行を出し、見出しと参加と作成の操作は残す", async () => {
      // Given
      const arrange: Arrange = ({ reads }) => {
        reads.teams.mockResolvedValue(FAILED);
      };

      // When
      await show({}, arrange);

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        "読み込みに失敗しました。",
      );
      expect(retry()).toBeEnabled();
      expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
      expect(joinAction()).toBeEnabled();
      expect(createAction()).toBeEnabled();
    });

    it("チームの一覧の取得に失敗した後、再試行を押すと、チームの一覧を読み直して一覧を出す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] }, ({ reads }) => {
        reads.teams.mockResolvedValueOnce(FAILED);
      });

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(rig.reads.teams).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
    });

    it("チームの一覧の取得に失敗したら、失敗の表示は一覧の区画に1つだけ出し、再試行で一覧を読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] }, ({ reads }) => {
        reads.teams.mockResolvedValueOnce(FAILED);
      });
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(
        screen.getAllByRole("button", { name: sharedText("fetchRetry") }),
      ).toHaveLength(1);

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(rig.reads.teams).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
    });

    it("ユーザー名を決めていなくても、一覧を出す", async () => {
      // Given
      const unnamed = { userName: null, teams: [] };

      // When
      await show(unnamed);

      // Then
      expect(screen.getByText(t("noTeams"))).toBeInTheDocument();
    });

    it("取得が届かずに通信できなくなった後、通信が戻ると、再試行を押さずに読み直して内容を出す", async () => {
      // Given
      const rig = await show(
        { teams: [teamWith("admin")] },
        ({ reads, connectivity }) => {
          reads.teams.mockImplementationOnce(offlineReply(connectivity));
        },
      );
      expect(screen.getByText(sharedText("offline"))).toBeInTheDocument();

      // When
      await act(async () => rig.connectivity.goOnline());
      await settle();

      // Then
      expect(rig.reads.teams).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
      expect(screen.queryByText(sharedText("offline"))).toBeNull();
    });
  });

  describe("参加と作成の操作", () => {
    it("「チームに参加」はコードの入力を開き、送ると入力のままのコードの参加の画面へ履歴を積んで進む", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await user.click(joinAction());
      await user.type(
        screen.getByRole("textbox", { name: invitationText("codeLabel") }),
        "abcd-oil1-2345",
      );

      // When
      await user.click(
        screen.getByRole("button", { name: invitationText("next") }),
      );
      await settle();

      // Then
      expect(rig.browser.navigation.go).toHaveBeenCalledExactlyOnceWith(
        "/teams/join?invite=abcd-oil1-2345",
      );
      expect(rig.reads.lookup_team_invite).not.toHaveBeenCalled();
      expect(rig.writeCount()).toBe(0);
    });

    it("ユーザー名が未設定なら、「チームに参加」はコードの入力より先にユーザー名の設定を出す", async () => {
      // Given
      const user = userEvent.setup();
      await show({ userName: null, teams: [] });

      // When
      await user.click(joinAction());
      await settle();

      // Then
      expect(screen.getByText(t("nameSetupForJoin"))).toBeInTheDocument();
      expect(
        screen.queryByRole("textbox", { name: invitationText("codeLabel") }),
      ).toBeNull();
    });

    it("「チームを作成」は、画面を移らずに作成のダイアログを開く", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();

      // When
      await user.click(createAction());
      await settle();

      // Then
      expect(
        screen.getByRole("dialog", { name: t("createTeam") }),
      ).toBeVisible();
      expect(rig.follow).not.toHaveBeenCalled();
      expect(rig.navigation.go).not.toHaveBeenCalled();
    });
  });
});
