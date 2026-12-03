import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { TeamResult } from "../domain/team";
import { TeamsScreen } from "./teams-screen";
import {
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({
  pathname: "/teams",
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => nav,
}));

const t = translatorFor("teams");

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

const teamsPending: Arrange = ({ gateway }) => {
  gateway.teams.mockReturnValue(new Promise(() => {}));
};

const addLink = () => screen.getByRole("link", { name: t("addTeam") });
const retry = () => screen.getByRole("button", { name: t("retry") });
const nameButton = (name = "佐藤") =>
  screen.getByRole("button", { name: t("userNameEditNamed", { name }) });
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
        ({ gateway }: Parameters<NonNullable<Arrange>>[0]) => {
          gateway.userName.mockReturnValue(new Promise(() => {}));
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
        expect(
          screen.getAllByTestId("user-name-skeleton").length,
        ).toBeGreaterThan(0);
        expect(
          screen.getAllByTestId("team-skeleton-row").length,
        ).toBeGreaterThan(0);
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
      const region = screen.getByRole("region", {
        name: t("joinedTeamsHeading"),
      });
      const rows = within(region).getAllByRole("link");
      expect(
        rows.map((link) => [link.textContent, link.getAttribute("href")]),
      ).toEqual([
        ["あされん", `/teams/${TEAM_ID}`],
        ["ゆうれん", "/teams/team-evening"],
      ]);
      expect(screen.queryByText(t("noTeams"))).toBeNull();
    });

    it("見出し「ユーザー名」と「参加中のチーム」は2つとも見出しで、それぞれの区画の名前になる", async () => {
      // Given

      // When
      await show();

      // Then
      for (const name of [t("userName"), t("joinedTeamsHeading")]) {
        expect(
          screen.getByRole("heading", { level: 2, name }),
        ).toBeInTheDocument();
        expect(screen.getByRole("region", { name })).toBeInTheDocument();
      }
    });

    it("参加中のチームがなければ、見出し「参加中のチーム」の下に「参加中のチームはありません」を出す", async () => {
      // Given
      const none = { teams: [] };

      // When
      await show(none);

      // Then
      expect(screen.getByText(t("noTeams"))).toBeInTheDocument();
      expect(screen.getAllByRole("link")).toEqual([addLink()]);
      expect(
        screen
          .getByRole("heading", { level: 2, name: t("joinedTeamsHeading") })
          .compareDocumentPosition(screen.getByText(t("noTeams"))),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it("操作は、ユーザー名の編集のボタン、チームの行のリンク、「チームに参加」のリンクだけである", async () => {
      // Given
      const teams = [teamWith("admin")];

      // When
      await show({ teams });

      // Then
      expect(
        screen
          .getAllByRole("button")
          .map((control) => control.getAttribute("aria-label")),
      ).toEqual([t("userNameEditNamed", { name: "佐藤" })]);
      expect(
        screen.getAllByRole("link").map((link) => link.textContent),
      ).toEqual(["朝練", t("addTeam")]);
    });

    it("取得に失敗したら、スケルトンの代わりに「読み込みに失敗しました。」と再試行だけを出し、ユーザー名と「チームに参加」を出さない", async () => {
      // Given
      const arrange: Arrange = ({ gateway }) => {
        gateway.teams.mockResolvedValue({ status: "failed" });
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
      const rig = await show({}, ({ gateway }) => {
        gateway.userName.mockResolvedValueOnce({ status: "failed" });
      });

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(rig.gateway.userName).toHaveBeenCalledTimes(2);
      expect(rig.gateway.teams).toHaveBeenCalledTimes(2);
      expect(nameButton()).toBeInTheDocument();
    });

    it("ユーザー名を決めていなくても、一覧を出し、名前の欄は空の表示の文言を出す", async () => {
      // Given
      const unnamed = { userName: null, teams: [] };

      // When
      await show(unnamed);

      // Then
      expect(screen.getByText(t("noTeams"))).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: t("userNameEdit") }),
      ).toHaveTextContent(t("userNamePlaceholder"));
      expect(addLink()).toBeInTheDocument();
    });

    it("通信できないときは、「ネットワークに接続されていません」と再試行を出し、「チームに参加」を出さない", async () => {
      // Given
      const arrange: Arrange = ({ gateway }) => {
        gateway.teams.mockResolvedValue({ status: "offline" });
      };

      // When
      await show({}, arrange);

      // Then
      expect(
        screen.getByText("ネットワークに接続されていません"),
      ).toBeInTheDocument();
      expect(retry()).toBeEnabled();
      expect(screen.queryByRole("link", { name: t("addTeam") })).toBeNull();
    });

    it.each<[string, TeamResult<never>]>([
      ["失敗", { status: "failed" }],
      ["オフライン", { status: "offline" }],
    ])(
      "取得の%sの後に再試行すると、読み直して内容を出す",
      async (_name, result) => {
        // Given
        const user = userEvent.setup();
        const rig = await show(
          { teams: [teamWith("admin")] },
          ({ gateway }) => {
            gateway.teams.mockResolvedValueOnce(result);
          },
        );

        // When
        await user.click(retry());
        await settle();

        // Then
        expect(rig.gateway.teams).toHaveBeenCalledTimes(2);
        expect(screen.getByRole("link", { name: "朝練" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: t("retry") })).toBeNull();
      },
    );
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

    it.each<[string, Arrange | undefined, Options]>([
      ["0件", undefined, { teams: [] }],
      ["一覧あり", undefined, { teams: [teamWith("admin")] }],
    ])(
      "%sのときも、チームの一覧の区画の外にあり、本文の後に出る",
      async (_name, arrange, options) => {
        // Given

        // When
        await show(options, arrange);

        // Then
        const region = screen.getByRole("region", {
          name: t("joinedTeamsHeading"),
        });
        expect(region).not.toContainElement(addLink());
        expect(region.compareDocumentPosition(addLink())).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
      },
    );

    it.each<[string, Arrange]>([
      ["読み込み中", teamsPending],
      [
        "読み込みの失敗",
        ({ gateway }) => gateway.teams.mockResolvedValue({ status: "failed" }),
      ],
    ])("%sのときは、出さない", async (_name, arrange) => {
      // Given

      // When
      await show({}, arrange);

      // Then
      expect(screen.queryByRole("link", { name: t("addTeam") })).toBeNull();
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
      expect(rig.gateway.teams).toHaveBeenCalledTimes(1);
    });
  });
});

describe("ユーザー名の編集", () => {
  async function change(user: User, text: string) {
    await user.click(nameButton());
    await user.clear(nameInput());
    if (text !== "") await user.type(nameInput(), text);
  }

  it("保存済みの名前のボタンで表示し、押すまで入力欄を出さない", async () => {
    // Given

    // When
    await show();

    // Then
    expect(nameButton()).toHaveTextContent("佐藤");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("名前を変えてEnterで確定すると、新しい名前で1回保存して表示し、読み直さず、表示のボタンにフォーカスがある", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show();
    await change(user, "鈴木");

    // When
    await user.keyboard("{Enter}");
    await settle();

    // Then
    expect(rig.gateway.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "鈴木",
    );
    expect(nameButton("鈴木")).toHaveTextContent("鈴木");
    expect(nameButton("鈴木")).toHaveFocus();
    expect(rig.gateway.userName).toHaveBeenCalledTimes(1);
  });

  it("名前を変えて入力欄の外へフォーカスを移すと、Enterと同じに確定し、フォーカスは移した先に残る", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show();
    await change(user, "鈴木");

    // When
    await user.tab();
    await settle();

    // Then
    expect(rig.gateway.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "鈴木",
    );
    expect(nameButton("鈴木")).toBeInTheDocument();
    expect(addLink()).toHaveFocus();
  });

  it.each([
    ["Enter", "{Enter}"],
    ["外の操作", "{Tab}"],
  ])(
    "空にして%sで確定すると、送らず、変更前の名前の表示に戻り、失敗の文言を出さない",
    async (_name, key) => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await change(user, "");

      // When
      await user.keyboard(key);
      await settle();

      // Then
      expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
      expect(nameButton()).toHaveTextContent("佐藤");
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  describe("送っている間", () => {
    async function sending(user: User) {
      await show({}, ({ gateway }) => {
        gateway.updateUserName.mockReturnValue(new Promise(() => {}));
      });
      await change(user, "鈴木");
      await user.keyboard("{Enter}");
    }

    it("入力した新しい名前を表示し、表示のボタンは押しても編集にならない", async () => {
      // Given
      const user = userEvent.setup();
      await sending(user);

      // When
      await user.click(nameButton("鈴木"));

      // Then
      expect(nameButton("鈴木")).toHaveTextContent("鈴木");
      expect(nameButton("鈴木")).toHaveAttribute("aria-disabled", "true");
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("Enterで確定した直後も、フォーカスは表示のボタンにある", async () => {
      // Given
      const user = userEvent.setup();

      // When
      await sending(user);

      // Then
      expect(nameButton("鈴木")).toHaveFocus();
    });
  });

  describe("失敗", () => {
    it.each<[string, TeamResult, string]>([
      ["失敗", { status: "failed" }, t("operationFailure.rename")],
      ["通信できない", { status: "offline" }, t("offline")],
    ])(
      "更新が%sなら、名前の下に文言を出し、保存済みの名前の表示に戻し、もう一度編集できる",
      async (_name, result, text) => {
        // Given
        const user = userEvent.setup();
        await show({}, ({ gateway }) => {
          gateway.updateUserName.mockResolvedValue(result);
        });
        await change(user, "鈴木");

        // When
        await user.keyboard("{Enter}");
        await settle();

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(text);
        expect(nameButton()).toHaveTextContent("佐藤");
        expect(nameButton()).not.toHaveAttribute("aria-disabled");
      },
    );

    it("通信できないときは、送らずに「ネットワークに接続されていません」を出し、保存済みの名前の表示に戻す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await change(user, "鈴木");
      rig.connectivity.goOffline();

      // When
      await user.keyboard("{Enter}");
      await settle();

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        "ネットワークに接続されていません",
      );
      expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
      expect(nameButton()).toHaveTextContent("佐藤");
    });

    it("失敗の後に次の確定を送るときは、前の失敗の文言を消す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ gateway }) => {
        gateway.updateUserName.mockResolvedValueOnce({ status: "failed" });
      });
      await change(user, "鈴木");
      await user.keyboard("{Enter}");
      await settle();
      rig.gateway.updateUserName.mockReturnValue(new Promise(() => {}));
      await change(user, "田中");

      // When
      await user.keyboard("{Enter}");

      // Then
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("失敗の後に別の画面へ移って戻ると、失敗の文言は残らない", async () => {
      // Given
      const user = userEvent.setup();
      renderWithTeams(
        <Toggleable>
          <TeamsScreen />
        </Toggleable>,
        {},
        ({ gateway }) => {
          gateway.updateUserName.mockResolvedValue({ status: "failed" });
        },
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
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("送っている間に外れて、後で結果が届いても、警告を出さない", async () => {
      // Given
      const user = userEvent.setup();
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const update = Promise.withResolvers<TeamResult>();
      const rig = await show({}, ({ gateway }) => {
        gateway.updateUserName.mockReturnValue(update.promise);
      });
      await change(user, "鈴木");
      await user.keyboard("{Enter}");
      rig.unmount();

      // When
      await act(async () => {
        update.resolve({ status: "failed" });
      });

      // Then
      expect(consoleError).not.toHaveBeenCalled();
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
    expect(nameButton("鈴木")).toBeInTheDocument();
    expect(rig.gateway.userName).toHaveBeenCalledTimes(2);
  });
});
