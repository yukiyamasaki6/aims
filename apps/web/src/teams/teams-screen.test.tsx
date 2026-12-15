import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DbResponse } from "@/server";
import { TeamsScreen } from "./teams-screen";
import {
  FAILED,
  offlineReply,
  ok,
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
type User = ReturnType<typeof userEvent.setup>;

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
// ユーザー名の区画の、編集のボタン。
const nameButton = () =>
  within(
    screen
      .getByRole("heading", { name: profileText("userName") })
      .closest("section") as HTMLElement,
  ).getByRole("button");
const nameInput = () =>
  screen.getByRole("textbox", { name: profileText("userName") });
const saveName = () =>
  screen.getByRole("button", { name: sharedText("nameSave") });

describe("TeamsScreen", () => {
  describe("読み込み", () => {
    it("チームの一覧の読み込みの間は、見出しとユーザー名を先に出し、チームの行の場所だけを読み込み中の表示にして、参加と作成の操作も出す", async () => {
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
      expect(nameButton()).toBeInTheDocument();
      expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
      expect(screen.queryByRole("link")).toBeNull();
      expect(joinAction()).toBeEnabled();
      expect(createAction()).toBeEnabled();
    });

    it("ユーザー名の読み込みの間は、見出しを先に出し、ユーザー名の場所だけを読み込み中の表示にして、チームの一覧は待たずに出す", async () => {
      // Given
      const arrange: Arrange = ({ reads }) => {
        reads.userName.mockReturnValue(pending());
      };

      // When
      await show({ teams: [teamWith("admin")] }, arrange);

      // Then
      expect(
        screen.getByRole("heading", { name: profileText("userName") }),
      ).toBeVisible();
      expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
    });

    it("読み込めたら、チームを名前の昇順に、各チームの画面へのリンクで、チームの名前だけを持つ行として出す", async () => {
      // Given
      const teams = [
        teamWith("admin", { id: "team-evening", name: "ゆうれん" }),
        teamWith("member", { id: TEAM_ID, name: "あされん" }),
      ];

      // When
      await show({ teams });

      // Then
      const rows = screen.getAllByRole("link");
      expect(
        rows.map((link) => [link.textContent, link.getAttribute("href")]),
      ).toEqual([
        ["あされん", `/teams/${TEAM_ID}`],
        ["ゆうれん", "/teams/team-evening"],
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

    it("チームの一覧の取得に失敗したら、一覧の区画に「読み込みに失敗しました。」と再試行を出し、見出しとユーザー名と参加と作成の操作は残す", async () => {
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
      expect(nameButton()).toBeInTheDocument();
      expect(joinAction()).toBeEnabled();
      expect(createAction()).toBeEnabled();
    });

    it("チームの一覧の取得に失敗した後、再試行を押すと、チームの一覧とユーザー名を読み直して一覧を出す", async () => {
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
      expect(rig.reads.userName).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
    });

    it("ユーザー名の取得に失敗したら、ユーザー名の区画に失敗の表示と再試行を出し、チームの一覧は出して、再試行でユーザー名だけを読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] }, ({ reads }) => {
        reads.userName.mockResolvedValueOnce(FAILED);
      });
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(rig.reads.userName).toHaveBeenCalledTimes(2);
      expect(rig.reads.teams).toHaveBeenCalledTimes(1);
      expect(nameButton()).toBeInTheDocument();
    });

    it("チームの一覧とユーザー名の両方を取得できなければ、失敗の表示は一覧の区画に1つだけ出し、再試行で両方を読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] }, ({ reads }) => {
        reads.teams.mockResolvedValueOnce(FAILED);
        reads.userName.mockResolvedValueOnce(FAILED);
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
      expect(rig.reads.userName).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
      expect(nameButton()).toBeInTheDocument();
    });

    it("ユーザー名を決めていなくても、一覧を出し、名前の欄は空の表示の文言を出す", async () => {
      // Given
      const unnamed = { userName: null, teams: [] };

      // When
      await show(unnamed);

      // Then
      expect(screen.getByText(t("noTeams"))).toBeInTheDocument();
      expect(nameButton()).toHaveTextContent(
        profileText("userNamePlaceholder"),
      );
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

    it("コードの入力はEscで閉じ、進まない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await user.click(joinAction());
      expect(screen.getByRole("dialog")).toBeVisible();

      // When
      await user.keyboard("{Escape}");
      await settle();

      // Then
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rig.browser.navigation.go).not.toHaveBeenCalled();
    });

    it("ユーザー名が未設定なら、「チームに参加」はコードの入力より先にユーザー名の設定を出し、設定をやめると閉じる", async () => {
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
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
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

  describe("一覧を読み直さない", () => {
    it("ユーザー名を変えても、チームを読み直さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] });
      await user.click(nameButton());
      await user.clear(nameInput());
      await user.type(nameInput(), "鈴木");

      // When
      await user.click(saveName());
      await settle();

      // Then
      expect(rig.reads.teams).toHaveBeenCalledTimes(1);
    });
  });
});

describe("ユーザー名の編集", () => {
  async function change(user: User, text: string) {
    await user.click(nameButton());
    await user.clear(nameInput());
    if (text !== "") await user.type(nameInput(), text);
  }

  it.each([
    ["佐藤", {}],
    ["未設定", { userName: null }],
  ])(
    "名前(%s)を押してダイアログで保存すると、新しい名前で1回保存して表示し、読み直さない",
    async (_name, options) => {
      // Given
      const user = userEvent.setup();
      const rig = await show(options);
      await change(user, "鈴木");

      // When
      await user.click(saveName());
      await settle();

      // Then
      expect(rig.writes.updateUserName).toHaveBeenCalledExactlyOnceWith(
        "user-1",
        "鈴木",
      );
      expect(nameButton()).toHaveTextContent("鈴木");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rig.reads.userName).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
  ])(
    "%sにして保存すると、送らず、ダイアログを開いたまま名前を求める",
    async (_state, value) => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await change(user, value);

      // When
      await user.click(saveName());
      await settle();

      // Then
      expect(rig.writes.updateUserName).not.toHaveBeenCalled();
      expect(nameInput()).toHaveAccessibleDescription(profileText("required"));
    },
  );

  it("更新が失敗なら、ダイアログを閉じずに入力と理由を保つ", async () => {
    // Given
    const user = userEvent.setup();
    await show({}, ({ writes }) => {
      writes.updateUserName.mockResolvedValue(FAILED);
    });
    await change(user, "鈴木");

    // When
    await user.click(saveName());
    await settle();

    // Then
    expect(nameInput()).toHaveValue("鈴木");
    expect(screen.getByRole("alert")).toHaveTextContent(profileText("failed"));
    expect(nameInput()).not.toBeInvalid();
    expect(saveName()).toBeEnabled();
  });

  it("保存の応答を待つ間に画面を離れると、届いた結果を表示に使わず、戻ると名前を読み直して表示する", async () => {
    // Given
    const user = userEvent.setup();
    const reply = Promise.withResolvers<DbResponse>();
    const rig = renderWithTeams(<TeamsScreen />, {}, ({ writes }) => {
      writes.updateUserName.mockReturnValueOnce(reply.promise);
    });
    await settle();
    await change(user, "鈴木");
    await user.click(saveName());
    rig.update(null);

    // When
    reply.resolve(ok());
    await settle();
    rig.update(<TeamsScreen />);
    await settle();

    // Then
    expect(nameButton()).toHaveTextContent("佐藤");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rig.reads.userName).toHaveBeenCalledTimes(2);
  });
});
