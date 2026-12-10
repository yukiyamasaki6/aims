import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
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

const addLink = () => screen.getByRole("link", { name: t("addTeam") });
const retry = () =>
  screen.getByRole("button", { name: sharedText("fetchRetry") });
// ユーザー名の区画の、編集のボタン。
const nameButton = () =>
  within(
    screen
      .getByRole("heading", { name: t("userName") })
      .closest("section") as HTMLElement,
  ).getByRole("button");
const nameInput = () => screen.getByRole("textbox", { name: t("userName") });

// 画面の外から、画面を外して戻すボタンと一緒に描く。
function Toggleable({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setShown((on) => !on)}>
        toggle
      </button>
      {shown && children}
    </>
  );
}
const toggle = () => screen.getByRole("button", { name: "toggle" });

describe("TeamsScreen", () => {
  describe("読み込み", () => {
    it.each([
      ["チームの一覧", teamsPending],
      [
        "ユーザー名",
        ({ reads }: Parameters<NonNullable<Arrange>>[0]) => {
          reads.userName.mockReturnValue(pending());
        },
      ],
    ])(
      "%sの読み込みの間は、ヘッダー「チーム」と本文全体のスケルトン1つだけを出し、ユーザー名と一覧の内容も、操作も、「チームに参加」も出さない",
      async (_name, arrange) => {
        // Given

        // When
        await show({}, arrange);

        // Then
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
          t("title"),
        );
        expect(screen.getAllByRole("status")).toHaveLength(1);
        expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
        expect(screen.queryByRole("button")).toBeNull();
        expect(screen.queryByRole("link")).toBeNull();
        expect(screen.queryByText(t("userName"))).toBeNull();
      },
    );

    it("読み込めたら、チームを名前の昇順に、各チームの画面へのリンクで、チームの名前だけを持つ行として出す", async () => {
      // Given
      const teams = [
        teamWith("admin", { id: "team-evening", name: "ゆうれん" }),
        teamWith("member", { id: TEAM_ID, name: "あされん" }),
      ];

      // When
      await show({ teams });

      // Then
      const rows = screen
        .getAllByRole("link")
        .filter((link) => link !== addLink());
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
      expect(screen.getAllByRole("link")).toEqual([addLink()]);
    });

    it("取得に失敗したら、スケルトンの代わりに「読み込みに失敗しました。」と再試行だけを出し、ユーザー名と「チームに参加」を出さない", async () => {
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
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("button", { name: /ユーザー名/ })).toBeNull();
      expect(screen.queryByRole("link", { name: t("addTeam") })).toBeNull();
    });

    it("ユーザー名の取得に失敗したときも、同じ失敗の表示と再試行を出し、再試行で両方を読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ reads }) => {
        reads.userName.mockResolvedValueOnce(FAILED);
      });

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(rig.reads.userName).toHaveBeenCalledTimes(2);
      expect(rig.reads.teams).toHaveBeenCalledTimes(2);
      expect(nameButton()).toBeInTheDocument();
    });

    it("ユーザー名を決めていなくても、一覧を出し、名前の欄は空の表示の文言を出す", async () => {
      // Given
      const unnamed = { userName: null, teams: [] };

      // When
      await show(unnamed);

      // Then
      expect(screen.getByText(t("noTeams"))).toBeInTheDocument();
      expect(nameButton()).toHaveTextContent(t("userNamePlaceholder"));
      expect(addLink()).toBeInTheDocument();
    });

    it("取得が届かずに通信できなくなった後、通信が戻ると、再試行を押さずに読み直して内容を出す", async () => {
      // Given
      const rig = await show(
        { teams: [teamWith("admin")] },
        ({ reads, connectivity }) => {
          reads.teams.mockImplementationOnce(offlineReply(connectivity));
        },
      );
      expect(screen.getByText(sharedText("fetchOffline"))).toBeInTheDocument();

      // When
      await act(async () => rig.connectivity.goOnline());
      await settle();

      // Then
      expect(rig.reads.teams).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
      expect(screen.queryByText(sharedText("fetchOffline"))).toBeNull();
    });
  });

  describe("「チームに参加」", () => {
    it("チームの追加の画面へのリンクで、名前は表示の文字である", async () => {
      // Given
      const none = { teams: [] };

      // When
      await show(none);

      // Then
      expect(addLink()).toHaveAttribute("href", "/teams/new");
      expect(addLink()).not.toHaveAttribute("aria-label");
    });
  });

  describe("一覧を読み直さない", () => {
    it("ユーザー名を変えても、チームを読み直さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] });
      await user.click(nameButton());
      await user.clear(nameInput());

      // When
      await user.type(nameInput(), "鈴木{Enter}");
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

  it("名前を変えてEnterで確定すると、新しい名前で1回保存して表示し、読み直さない", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show();
    await change(user, "鈴木");

    // When
    await user.keyboard("{Enter}");
    await settle();

    // Then
    expect(rig.writes.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "鈴木",
    );
    expect(nameButton()).toHaveTextContent("鈴木");
    expect(rig.reads.userName).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["空", "Enter", "", "{Enter}"],
    ["空白だけ", "Enter", "   ", "{Enter}"],
  ])(
    "%sにして%sで確定すると、送らず、変更前の名前の表示に戻り、失敗の文言を出さない",
    async (_state, _name, value, key) => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await change(user, value);

      // When
      await user.keyboard(key);
      await settle();

      // Then
      expect(rig.writes.updateUserName).not.toHaveBeenCalled();
      expect(nameButton()).toHaveTextContent("佐藤");
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  describe("送っている間", () => {
    async function sending(user: User) {
      await show({}, ({ writes }) => {
        writes.updateUserName.mockReturnValue(pending());
      });
      await change(user, "鈴木");
      await user.keyboard("{Enter}");
    }

    it("入力した新しい名前を表示し、表示のボタンは押しても編集にならない", async () => {
      // Given
      const user = userEvent.setup();
      await sending(user);

      // When
      await user.click(nameButton());

      // Then
      expect(nameButton()).toHaveTextContent("鈴木");
      expect(nameButton()).toBeDisabled();
      expect(screen.queryByRole("textbox")).toBeNull();
    });
  });

  describe("失敗", () => {
    it("更新が失敗なら、文言を出し、保存済みの名前の表示に戻し、もう一度編集できる", async () => {
      // Given
      const user = userEvent.setup();
      await show({}, ({ writes }) => {
        writes.updateUserName.mockResolvedValue(FAILED);
      });
      await change(user, "鈴木");

      // When
      await user.keyboard("{Enter}");
      await settle();

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        t("operationFailure.rename"),
      );
      expect(nameButton()).toHaveTextContent("佐藤");
      expect(nameButton()).toBeEnabled();
    });

    it("失敗の後に次の確定を送るときは、前の失敗の文言を消す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ writes }) => {
        writes.updateUserName.mockResolvedValueOnce(FAILED);
      });
      await change(user, "鈴木");
      await user.keyboard("{Enter}");
      await settle();
      rig.writes.updateUserName.mockReturnValue(pending());
      await change(user, "田中");

      // When
      await user.keyboard("{Enter}");

      // Then
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("成功した後に、別の画面へ移って戻ると、名前を読み直して新しい名前を表示する", async () => {
    // Given
    const user = userEvent.setup();
    const rig = renderWithTeams(
      <Toggleable>
        <TeamsScreen />
      </Toggleable>,
    );
    await settle();
    await change(user, "鈴木");
    await user.keyboard("{Enter}");
    await settle();

    // When
    await user.click(toggle());
    await user.click(toggle());
    await settle();

    // Then
    expect(nameButton()).toHaveTextContent("鈴木");
    expect(rig.reads.userName).toHaveBeenCalledTimes(2);
  });

  it("保存の応答を待つ間に画面を離れると、届いた結果を表示に使わず、戻ると名前を読み直して表示する", async () => {
    // Given
    const user = userEvent.setup();
    const reply = Promise.withResolvers<DbResponse>();
    const rig = renderWithTeams(
      <Toggleable>
        <TeamsScreen />
      </Toggleable>,
      {},
      ({ writes }) => {
        writes.updateUserName.mockReturnValueOnce(reply.promise);
      },
    );
    await settle();
    await change(user, "鈴木");
    await user.keyboard("{Enter}");
    await user.click(toggle());

    // When
    reply.resolve(ok());
    await user.click(toggle());
    await settle();

    // Then
    expect(nameButton()).toHaveTextContent("佐藤");
    expect(nameButton()).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rig.reads.userName).toHaveBeenCalledTimes(2);
  });
});
