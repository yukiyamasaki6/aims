import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DbResponse } from "@/server";
import { TeamAddScreen } from "./team-add-screen";
import {
  FAILED,
  NO_MATCH_REFUSAL,
  ok,
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const t = translatorFor("teams");
const sharedText = translatorFor("shared");

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];
type User = ReturnType<typeof userEvent.setup>;

const INVITE_CODE = "0123456789AB";
// 招待コードを持つ、ほかの利用者のチーム。
const joinable = [
  teamWith("admin", {
    inviteCode: INVITE_CODE,
    members: [{ userId: "user-2", name: "鈴木", role: "admin" }],
  }),
];

afterEach(() => {
  vi.restoreAllMocks();
});

// 応答を返さない問い合わせ。
const pending = () => new Promise<never>(() => {});

// 名前を決めている利用者として描く。
async function show(options: Options = {}, arrange?: Arrange) {
  const rig = renderWithTeams(<TeamAddScreen />, options, arrange);
  await settle();
  return rig;
}

const codeInput = () => screen.getByRole("textbox", { name: t("inviteCode") });
const nameInput = () => screen.getByRole("textbox", { name: t("teamName") });
const joinButton = () =>
  screen.getByRole("button", { name: t("joinOtherTeam") });
const createButton = () =>
  screen.getByRole("button", { name: t("createOwnTeam") });

// 区画に出る失敗は、その区画(ボタンと同じ`form`)の中の通知である。
const alertOf = (button: HTMLElement) => {
  const section = button.closest("form");
  if (!section) throw new Error("ボタンが区画に入っていない");
  return within(section).queryByRole("alert");
};

async function fillAndJoin(user: User, code = INVITE_CODE) {
  await user.type(codeInput(), code);
  await user.click(joinButton());
  await settle();
}

async function fillAndCreate(user: User, name = "夜練") {
  await user.type(nameInput(), name);
  await user.click(createButton());
  await settle();
}

describe("TeamAddScreen: ユーザー名", () => {
  const start = () => screen.getByRole("button", { name: t("userNameStart") });
  const userNameInput = () =>
    screen.queryByRole("textbox", { name: t("userName") });

  it("ユーザー名の読み込みの間は、本文全体のスケルトン1つを出し、入力欄とボタンを出さない", async () => {
    // Given
    const arrange: Arrange = ({ reads }) => {
      reads.userName.mockReturnValue(pending());
    };

    // When
    await show({}, arrange);

    // Then
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("ユーザー名の取得が失敗なら、失敗の文言と再試行だけを出す", async () => {
    // Given
    const arrange: Arrange = ({ reads }) => {
      reads.userName.mockResolvedValue(FAILED);
    };

    // When
    await show({}, arrange);

    // Then
    expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: sharedText("fetchRetry") }),
    ).toBeEnabled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ユーザー名を決めていなければ、設定の画面だけを出し、移さず、設定に成功すると追加の画面を出す", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show({ userName: null });
    const onlySetup =
      userNameInput() !== null &&
      screen.queryByRole("textbox", { name: t("inviteCode") }) === null &&
      screen.queryByRole("textbox", { name: t("teamName") }) === null;

    // When
    await user.type(userNameInput() as HTMLElement, "佐藤");
    await user.click(start());
    await settle();

    // Then
    expect(onlySetup).toBe(true);
    expect(rig.navigation.replace).not.toHaveBeenCalled();
    expect(rig.writes.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "佐藤",
    );
    expect(userNameInput()).toBeNull();
    expect(codeInput()).toBeInTheDocument();
    expect(nameInput()).toBeInTheDocument();
  });
});

describe("TeamAddScreen", () => {
  describe("表示", () => {
    it("ヘッダーに「戻る」と「チームを追加」を出し、加入と作成の区画を同時に出す", async () => {
      // Given

      // When
      await show();

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("addTeam"),
      );
      expect(screen.getByRole("link", { name: t("back") })).toHaveAttribute(
        "href",
        "/teams",
      );
      expect(codeInput()).toHaveValue("");
      expect(joinButton()).toBeInTheDocument();
      expect(nameInput()).toHaveValue("");
      expect(createButton()).toBeInTheDocument();
    });

    it.each([
      ["加入", "空", "", joinButton, codeInput, "inviteCodeRequired"],
      ["作成", "空", "", createButton, nameInput, "teamNameRequired"],
      ["作成", "空白だけ", "   ", createButton, nameInput, "teamNameRequired"],
    ] as const)(
      "%sの欄が%sのままボタンを押すと、何も送らず、移らず、欄を不正にして欄の下に入力を求める文言を出す",
      async (_name, _state, value, submit, field, required) => {
        // Given
        const user = userEvent.setup();
        const rig = await show();
        if (value !== "") await user.type(field(), value);

        // When
        await user.click(submit());
        await settle();

        // Then
        expect(rig.writeCount()).toBe(0);
        expect(rig.navigation.go).not.toHaveBeenCalled();
        expect(field()).toHaveAttribute("aria-invalid", "true");
        expect(field()).toHaveAccessibleDescription(t(required));
        expect(screen.getAllByText(t(required))).toHaveLength(1);
        expect(alertOf(submit())).toBeNull();
        expect(submit()).toBeEnabled();
      },
    );

    it("入力を求める文言が出た後に、入力して押し直すと、文言を消して送る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await user.click(createButton());
      await user.type(nameInput(), "夜練");

      // When
      await user.click(createButton());
      await settle();

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledExactlyOnceWith({
        p_name: "夜練",
      });
      expect(screen.queryByText(t("teamNameRequired"))).toBeNull();
      expect(nameInput()).toHaveAttribute("aria-invalid", "false");
    });
  });

  describe("加入", () => {
    it("招待コードを前後の空白も変えずに1回送り、成功すると返ったIDのチームの画面へ進み、名前を更新しない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable }, ({ writes }) => {
        writes.join_team.mockResolvedValue(ok(TEAM_ID));
      });

      // When
      await fillAndJoin(user, ` ${INVITE_CODE} `);

      // Then
      expect(rig.writes.join_team).toHaveBeenCalledExactlyOnceWith({
        p_invite_code: ` ${INVITE_CODE} `,
      });
      expect(rig.navigation.go).toHaveBeenCalledExactlyOnceWith(
        `/teams/${TEAM_ID}`,
      );
      expect(rig.writes.updateUserName).not.toHaveBeenCalled();
    });

    it.each([
      ["「-」だけ", "-"],
      ["空白だけ", "   "],
    ])(
      "%sの入力も、空ではないため送り、一致しないため入力欄を不正にして一致なしの文を出す",
      async (_name, input) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({ teams: joinable }, ({ writes }) => {
          writes.join_team.mockResolvedValue(NO_MATCH_REFUSAL);
        });

        // When
        await fillAndJoin(user, input);

        // Then
        expect(rig.writes.join_team).toHaveBeenCalledTimes(1);
        expect(codeInput()).toHaveAttribute("aria-invalid", "true");
        expect(codeInput()).toHaveAccessibleDescription(t("noMatchFailure"));
        expect(screen.queryByText(t("inviteCodeRequired"))).toBeNull();
        expect(rig.navigation.go).not.toHaveBeenCalled();
      },
    );

    it("招待コードの入力欄でEnterを押すと、加入だけが送られる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable });
      await user.type(codeInput(), INVITE_CODE);
      await user.type(nameInput(), "夜練");

      // When
      await user.type(codeInput(), "{Enter}");
      await settle();

      // Then
      expect(rig.writes.join_team).toHaveBeenCalledTimes(1);
      expect(rig.writes.create_team).not.toHaveBeenCalled();
    });

    it("招待コードに一致するチームが無いときは、入力欄を不正にして欄に文を出し、加入と作成の区画の通知には出さず、入力を残す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable }, ({ writes }) => {
        writes.join_team.mockResolvedValue(NO_MATCH_REFUSAL);
      });

      // When
      await fillAndJoin(user, "ZZZZZZZZZZZZ");

      // Then
      const message = screen.getByText(t("noMatchFailure"));
      expect(codeInput()).toHaveAttribute("aria-invalid", "true");
      expect(codeInput()).toHaveAttribute("aria-describedby", message.id);
      expect(alertOf(joinButton())).toBeNull();
      expect(alertOf(createButton())).toBeNull();
      expect(nameInput()).toHaveAttribute("aria-invalid", "false");
      expect(codeInput()).toHaveValue("ZZZZZZZZZZZZ");
      expect(joinButton()).toBeEnabled();
      expect(rig.navigation.go).not.toHaveBeenCalled();
      expect(rig.writes.join_team).toHaveBeenCalledTimes(1);
    });
  });

  describe("作成", () => {
    it("名前で1回送り、成功すると返ったIDのチームの画面へ進む", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();

      // When
      await fillAndCreate(user, "夜練");

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledExactlyOnceWith({
        p_name: "夜練",
      });
      expect(rig.navigation.go).toHaveBeenCalledExactlyOnceWith(
        "/teams/new-team-1",
      );
    });

    it("チーム名の入力欄でEnterを押すと、作成だけが送られる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable });
      await user.type(codeInput(), INVITE_CODE);
      await user.type(nameInput(), "夜練");

      // When
      await user.type(nameInput(), "{Enter}");
      await settle();

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
      expect(rig.writes.join_team).not.toHaveBeenCalled();
    });
  });

  describe("処理中", () => {
    async function pendingCreate(user: User) {
      const rig = await show({}, ({ writes }) => {
        writes.create_team.mockReturnValue(pending());
      });
      await user.type(nameInput(), "夜練");
      await user.click(createButton());
      return rig;
    }

    it("送っている間は、2つのボタンを無効にし、入力欄と入力は残す", async () => {
      // Given
      const user = userEvent.setup();

      // When
      await pendingCreate(user);

      // Then
      expect(codeInput()).toBeEnabled();
      expect(nameInput()).toBeEnabled();
      expect(joinButton()).toBeDisabled();
      expect(createButton()).toBeDisabled();
      expect(nameInput()).toHaveValue("夜練");
    });

    it("重ねて押しても(Enterを含む)、問い合わせは1回のままである", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await pendingCreate(user);
      await user.type(codeInput(), "CODE");

      // When
      await user.click(createButton());
      await user.type(nameInput(), "{Enter}");
      await user.click(joinButton());

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
      expect(rig.writes.join_team).not.toHaveBeenCalled();
    });

    it("成功した後も、画面を移るまで、名前の欄でEnterを押しても送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await fillAndCreate(user);

      // When
      await user.type(nameInput(), "{Enter}");
      await settle();

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
      expect(rig.navigation.go).toHaveBeenCalledTimes(1);
    });

    it("成功した後も、画面を移るまで、押しても何もしない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await fillAndCreate(user);

      // When
      await user.click(createButton());
      await settle();

      // Then
      expect(rig.navigation.go).toHaveBeenCalledTimes(1);
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
    });
  });

  describe("失敗", () => {
    it.each([
      [
        "加入",
        "join_team",
        fillAndJoin,
        codeInput,
        joinButton,
        createButton,
        "operationFailure.joinTeam",
      ],
      [
        "作成",
        "create_team",
        fillAndCreate,
        nameInput,
        createButton,
        joinButton,
        "operationFailure.createTeam",
      ],
    ] as const)(
      "%sが失敗すると、その区画に文言を出し、もう片方の区画と欄には出さず、入力を残し、画面を移らず、処理中を解く",
      async (_name, method, fill, field, submit, other, message) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, ({ writes }) => {
          writes[method].mockResolvedValue(FAILED);
        });

        // When
        await fill(user, "入力");

        // Then
        const alert = alertOf(submit());
        expect(alert).toHaveTextContent(t(message));
        expect(screen.getAllByRole("alert")).toEqual([alert]);
        expect(alertOf(other())).toBeNull();
        expect(field()).toHaveAttribute("aria-invalid", "false");
        expect(field()).toHaveValue("入力");
        expect(rig.navigation.go).not.toHaveBeenCalled();
        expect(submit()).toBeEnabled();
      },
    );
  });

  describe("失敗の後の操作", () => {
    it.each([
      ["通常の失敗", FAILED],
      ["招待コードの不一致", NO_MATCH_REFUSAL],
    ])(
      "%sの後に、別の区画の操作を始めると、前の失敗の文言と欄の不正を消す",
      async (_name, result) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, ({ writes }) => {
          writes.join_team.mockResolvedValue(result);
        });
        await fillAndJoin(user, "CODE");
        rig.writes.create_team.mockReturnValue(pending());
        await user.type(nameInput(), "夜練");

        // When
        await user.click(createButton());

        // Then
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText(t("noMatchFailure"))).toBeNull();
        expect(codeInput()).toHaveAttribute("aria-invalid", "false");
      },
    );

    it.each([
      ["通常の失敗", FAILED],
      ["招待コードの不一致", NO_MATCH_REFUSAL],
    ])(
      "%sの後の再送で成功すると、移り、失敗の文言と欄の不正を消す",
      async (_name, failure) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, ({ writes }) => {
          writes.join_team
            .mockResolvedValueOnce(failure)
            .mockResolvedValueOnce(ok(TEAM_ID));
        });
        await fillAndJoin(user, "CODE");

        // When
        await user.click(joinButton());
        await settle();

        // Then
        expect(rig.navigation.go).toHaveBeenCalledExactlyOnceWith(
          `/teams/${TEAM_ID}`,
        );
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText(t("noMatchFailure"))).toBeNull();
        expect(codeInput()).toHaveAttribute("aria-invalid", "false");
      },
    );
  });
});

describe("TeamAddScreen: ユーザー名の設定", () => {
  const unnamed = { userName: null };
  const start = () => screen.getByRole("button", { name: t("userNameStart") });
  const userNameInput = () =>
    screen.getByRole("textbox", { name: t("userName") });

  async function typeName(user: User, text: string) {
    await user.type(userNameInput(), text);
  }

  it("名前を決めていなければ、案内の文を出さず、空の通常の入力欄と「交流を開始」だけを出す", async () => {
    // Given

    // When
    await show(unnamed);

    // Then
    expect(userNameInput().closest("form")?.textContent).toBe(
      t("userName") + t("userNameStart"),
    );
    expect(userNameInput()).toHaveValue("");
    expect(userNameInput().tagName).toBe("INPUT");
    expect(start()).toBeEnabled();
    expect(screen.getAllByRole("button")).toEqual([start()]);
  });

  it("名前を入れて「交流を開始」を押すと、入力どおりに保存し、名前を読み直さずに追加の画面を出す", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show(unnamed);
    await typeName(user, " 佐藤 ");

    // When
    await user.click(start());
    await settle();

    // Then
    expect(rig.writes.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      " 佐藤 ",
    );
    expect(codeInput()).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: t("userNameStart") }),
    ).toBeNull();
    expect(rig.reads.userName).toHaveBeenCalledTimes(1);
  });

  it("入力欄でEnterを押すと、ボタンを押したときと同じに1回送る", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show(unnamed);
    await typeName(user, "佐藤");

    // When
    await user.keyboard("{Enter}");
    await settle();

    // Then
    expect(rig.writes.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "佐藤",
    );
    expect(codeInput()).toBeInTheDocument();
  });

  it("送っている間は、入力欄とボタンを変えず、ボタンだけを押せなくし、処理中の印と追加の画面を出さない", async () => {
    // Given
    const user = userEvent.setup();
    await show(unnamed, ({ writes }) => {
      writes.updateUserName.mockReturnValue(pending());
    });
    await typeName(user, "佐藤");

    // When
    await user.click(start());

    // Then
    expect(userNameInput()).toHaveValue("佐藤");
    expect(userNameInput()).toBeEnabled();
    expect(start()).toBeDisabled();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("textbox", { name: t("inviteCode") })).toBeNull();
  });

  it("送っている間に、もう一度押しても、Enterを押しても、送るのは1回のままである", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show(unnamed, ({ writes }) => {
      writes.updateUserName.mockReturnValue(pending());
    });
    await typeName(user, "佐藤");
    await user.click(start());

    // When
    await user.click(start());
    await user.keyboard("{Enter}");

    // Then
    expect(rig.writes.updateUserName).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
  ])(
    "%sのまま押すと、送らず、欄を不正にして欄の下に入力を求める文言を出し、ボタンを押せなくしない",
    async (_state, value) => {
      // Given
      const user = userEvent.setup();
      const rig = await show(unnamed);
      if (value !== "") await typeName(user, value);

      // When
      await user.click(start());
      await settle();

      // Then
      expect(rig.writes.updateUserName).not.toHaveBeenCalled();
      expect(userNameInput()).toHaveAttribute("aria-invalid", "true");
      expect(userNameInput()).toHaveAccessibleDescription(
        t("userNameRequired"),
      );
      expect(screen.queryByRole("alert")).toBeNull();
      expect(start()).toBeEnabled();
    },
  );

  it("更新が失敗なら、文言を「交流を開始」と同じフォームの中に出し、入力を残し、もう一度押せる", async () => {
    // Given
    const user = userEvent.setup();
    await show(unnamed, ({ writes }) => {
      writes.updateUserName.mockResolvedValue(FAILED);
    });
    await typeName(user, "佐藤");

    // When
    await user.click(start());
    await settle();

    // Then
    expect(screen.getByRole("alert")).toHaveTextContent(
      t("operationFailure.rename"),
    );
    expect(start().closest("form")).toContainElement(screen.getByRole("alert"));
    expect(userNameInput()).toHaveValue("佐藤");
    expect(start()).toBeEnabled();
  });

  it("失敗の後にもう一度送るときに、前の失敗の文言を消す", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show(unnamed, ({ writes }) => {
      writes.updateUserName.mockResolvedValueOnce(FAILED);
    });
    await typeName(user, "佐藤");
    await user.click(start());
    await settle();
    rig.writes.updateUserName.mockReturnValue(pending());

    // When
    await user.click(start());

    // Then
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("応答を待つ間に画面を離れると、届いた失敗を表示に使わない", async () => {
    // Given
    const user = userEvent.setup();
    const reply = Promise.withResolvers<DbResponse>();
    const rig = await show(unnamed, ({ writes }) => {
      writes.updateUserName.mockReturnValue(reply.promise);
    });
    await typeName(user, "佐藤");
    await user.click(start());
    rig.unmount();

    // When
    reply.resolve(FAILED);
    await settle();

    // Then
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rig.navigation.go).not.toHaveBeenCalled();
  });
});
