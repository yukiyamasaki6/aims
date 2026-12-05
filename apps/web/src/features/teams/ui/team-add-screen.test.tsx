import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { TeamAddScreen } from "./team-add-screen";
import {
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({
  pathname: "/teams/new",
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => nav,
}));

const t = translatorFor("teams");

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

beforeEach(() => {
  vi.clearAllMocks();
});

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

// 画面を外して戻すボタンと一緒に描く。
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

// 要素の後(文書順)にあるか。
const isAfter = (earlier: HTMLElement, later: HTMLElement) =>
  Boolean(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  );

// 区画のボタンの下に出る失敗は、その区画(ボタンと同じ`form`)の中の通知である。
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

const sentIds = (rig: Awaited<ReturnType<typeof show>>) =>
  rig.gateway.createTeam.mock.calls.map(([teamId]) => teamId);

describe("TeamAddScreen: ユーザー名", () => {
  const start = () => screen.getByRole("button", { name: t("userNameStart") });
  const userNameInput = () =>
    screen.queryByRole("textbox", { name: t("userName") });

  it("ユーザー名の読み込みの間は、本文全体のスケルトン1つを出し、入力欄とボタンを出さない", async () => {
    // Given
    const arrange: Arrange = ({ gateway }) => {
      gateway.userName.mockReturnValue(new Promise(() => {}));
    };

    // When
    await show({}, arrange);

    // Then
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(
      screen.getAllByTestId("team-add-skeleton-section").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["失敗", { status: "failed" } as const, t("loadFailed")],
    ["オフライン", { status: "offline" } as const, t("offline")],
  ])(
    "ユーザー名の取得が%sなら、失敗の文言と再試行だけを出す",
    async (_name, result, text) => {
      // Given
      const arrange: Arrange = ({ gateway }) => {
        gateway.userName.mockResolvedValue(result);
      };

      // When
      await show({}, arrange);

      // Then
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: t("retry") })).toBeEnabled();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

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
    expect(nav.replace).not.toHaveBeenCalled();
    expect(rig.gateway.updateUserName).toHaveBeenCalledExactlyOnceWith(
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

    it("加入の区画が、作成の区画より上にある", async () => {
      // Given

      // When
      await show();

      // Then
      expect(joinButton().compareDocumentPosition(createButton())).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(codeInput().compareDocumentPosition(nameInput())).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });

    it("チームを読み込む問い合わせを呼ばない", async () => {
      // Given

      // When
      const rig = await show();

      // Then
      expect(rig.gateway.teams).not.toHaveBeenCalled();
      expect(rig.gateway.team).not.toHaveBeenCalled();
    });

    it("2つのボタンは、入力が空のときも押せる状態で表示される", async () => {
      // Given

      // When
      await show();

      // Then
      expect(joinButton()).toBeEnabled();
      expect(createButton()).toBeEnabled();
    });

    it.each([
      ["加入", joinButton, codeInput],
      ["作成", createButton, nameInput],
    ] as const)(
      "空のまま%sのボタンを押すと、何も送らず、移らず、失敗の文言も出さず、表示を変えない",
      async (_name, submit, field) => {
        // Given
        const user = userEvent.setup();
        const rig = await show();

        // When
        await user.click(submit());
        await user.type(field(), "{Enter}");
        await settle();

        // Then
        expect(rig.writes()).toBe(0);
        expect(nav.push).not.toHaveBeenCalled();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(field()).toHaveValue("");
        expect(submit()).toBeEnabled();
      },
    );

    it("片方の区画の入力は、もう片方の区画の送信に影響しない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();
      await user.type(codeInput(), "CODE");

      // When
      await user.click(createButton());
      await settle();

      // Then
      expect(rig.gateway.createTeam).not.toHaveBeenCalled();
      expect(rig.gateway.joinTeam).not.toHaveBeenCalled();
    });
  });

  describe("加入", () => {
    it("招待コードを前後の空白も変えずに1回送り、成功すると返ったIDのチームの画面へ進み、名前を更新しない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable }, ({ gateway }) => {
        gateway.joinTeam.mockResolvedValue({ status: "ok", data: TEAM_ID });
      });

      // When
      await fillAndJoin(user, ` ${INVITE_CODE} `);

      // Then
      expect(rig.gateway.joinTeam).toHaveBeenCalledExactlyOnceWith(
        ` ${INVITE_CODE} `,
      );
      expect(nav.push).toHaveBeenCalledExactlyOnceWith(`/teams/${TEAM_ID}`);
      expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
    });

    it("「-」だけの入力も、空ではないため送り、一致しないため入力欄の下に失敗を出す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable }, ({ gateway }) => {
        gateway.joinTeam.mockResolvedValue({ status: "no-match" });
      });

      // When
      await fillAndJoin(user, "-");

      // Then
      expect(rig.gateway.joinTeam).toHaveBeenCalledTimes(1);
      expect(codeInput()).toHaveAttribute("aria-invalid", "true");
      expect(nav.push).not.toHaveBeenCalled();
    });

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
      expect(rig.gateway.joinTeam).toHaveBeenCalledTimes(1);
      expect(rig.gateway.createTeam).not.toHaveBeenCalled();
    });

    it("招待コードに一致するチームが無いときは、入力欄を不正にして欄の下に文を出し、ボタンの下と作成の区画には出さず、入力を残す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable }, ({ gateway }) => {
        gateway.joinTeam.mockResolvedValue({ status: "no-match" });
      });

      // When
      await fillAndJoin(user, "ZZZZZZZZZZZZ");

      // Then
      const message = screen.getByText(t("noMatchFailure"));
      expect(codeInput()).toHaveAttribute("aria-invalid", "true");
      expect(codeInput()).toHaveAttribute("aria-describedby", message.id);
      expect(isAfter(codeInput(), message)).toBe(true);
      expect(isAfter(message, joinButton())).toBe(true);
      expect(alertOf(joinButton())).toBeNull();
      expect(alertOf(createButton())).toBeNull();
      expect(nameInput()).toHaveAttribute("aria-invalid", "false");
      expect(codeInput()).toHaveValue("ZZZZZZZZZZZZ");
      expect(joinButton()).toBeEnabled();
      expect(nav.push).not.toHaveBeenCalled();
      expect(rig.gateway.joinTeam).toHaveBeenCalledTimes(1);
    });
  });

  describe("作成", () => {
    it("払い出したIDと名前で1回送り、成功するとそのIDのチームの画面へ進む", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();

      // When
      await fillAndCreate(user, "夜練");

      // Then
      expect(rig.gateway.createTeam).toHaveBeenCalledExactlyOnceWith(
        "new-team-1",
        "夜練",
      );
      expect(nav.push).toHaveBeenCalledExactlyOnceWith("/teams/new-team-1");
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
      expect(rig.gateway.createTeam).toHaveBeenCalledTimes(1);
      expect(rig.gateway.joinTeam).not.toHaveBeenCalled();
    });
  });

  describe("処理中", () => {
    async function pendingCreate(user: User) {
      const rig = await show({}, ({ gateway }) => {
        gateway.createTeam.mockReturnValue(new Promise(() => {}));
      });
      await user.type(nameInput(), "夜練");
      await user.click(createButton());
      return rig;
    }

    it("送っている間も、入力欄とボタンは押せない状態にならず、表示を変えない", async () => {
      // Given
      const user = userEvent.setup();

      // When
      await pendingCreate(user);

      // Then
      expect(codeInput()).toBeEnabled();
      expect(nameInput()).toBeEnabled();
      expect(joinButton()).toBeEnabled();
      expect(createButton()).toBeEnabled();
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
      expect(rig.gateway.createTeam).toHaveBeenCalledTimes(1);
      expect(rig.gateway.joinTeam).not.toHaveBeenCalled();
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
      expect(nav.push).toHaveBeenCalledTimes(1);
      expect(rig.gateway.createTeam).toHaveBeenCalledTimes(1);
    });
  });

  describe("失敗", () => {
    it.each([
      [
        "加入",
        "joinTeam",
        fillAndJoin,
        codeInput,
        joinButton,
        createButton,
        "operationFailure.joinTeam",
      ],
      [
        "作成",
        "createTeam",
        fillAndCreate,
        nameInput,
        createButton,
        joinButton,
        "operationFailure.createTeam",
      ],
    ] as const)(
      "%sが失敗すると、その区画のボタンの下に文言を出し、もう片方の区画と欄には出さず、入力を残し、画面を移らず、処理中を解く",
      async (_name, method, fill, field, submit, other, message) => {
        // Given
        const user = userEvent.setup();
        await show({}, ({ gateway }) => {
          gateway[method].mockResolvedValue({ status: "failed" });
        });

        // When
        await fill(user, "入力");

        // Then
        const alert = alertOf(submit());
        expect(alert).toHaveTextContent(t(message));
        expect(isAfter(submit(), alert as HTMLElement)).toBe(true);
        expect(screen.getAllByRole("alert")).toEqual([alert]);
        expect(alertOf(other())).toBeNull();
        expect(field()).toHaveAttribute("aria-invalid", "false");
        expect(field()).toHaveValue("入力");
        expect(nav.push).not.toHaveBeenCalled();
        expect(submit()).toBeEnabled();
      },
    );

    it.each([
      ["加入", joinButton, codeInput],
      ["作成", createButton, nameInput],
    ] as const)(
      "通信できないときは、送らずに「ネットワークに接続されていません」を%sの区画のボタンの下に出し、入力を残す",
      async (_name, submit, field) => {
        // Given
        const user = userEvent.setup();
        const rig = await show();
        await user.type(field(), "入力");
        rig.connectivity.goOffline();

        // When
        await user.click(submit());
        await settle();

        // Then
        expect(alertOf(submit())).toHaveTextContent(t("offline"));
        expect(isAfter(submit(), alertOf(submit()) as HTMLElement)).toBe(true);
        expect(rig.writes()).toBe(0);
        expect(field()).toHaveValue("入力");
      },
    );

    it("通信できるのにサインインを確認できないときは、操作の失敗の文言を出し、送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: joinable });
      await user.type(codeInput(), INVITE_CODE);
      rig.session.reading = { status: "unknown" };

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expect(alertOf(joinButton())).toHaveTextContent(
        t("operationFailure.joinTeam"),
      );
      expect(rig.writes()).toBe(0);
    });

    it("打ち切り(10,000ms)の作成は、失敗の文言を出して処理中を解き、入力を残す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ gateway }) => {
        gateway.createTeam.mockReturnValue(new Promise(() => {}));
      });
      await user.type(nameInput(), "夜練");
      await user.click(createButton());

      // When
      await act(() => rig.clock.advanceAsync(10_000));

      // Then
      expect(alertOf(createButton())).toHaveTextContent(
        t("operationFailure.createTeam"),
      );
      expect(createButton()).toBeEnabled();
      expect(nameInput()).toHaveValue("夜練");
    });

    it("打ち切りの後にやり直すと、同じIDで送る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ gateway }) => {
        gateway.createTeam.mockReturnValueOnce(new Promise(() => {}));
      });
      await user.type(nameInput(), "夜練");
      await user.click(createButton());
      await act(() => rig.clock.advanceAsync(10_000));

      // When
      await user.click(createButton());
      await settle();

      // Then
      expect(sentIds(rig)).toEqual(["new-team-1", "new-team-1"]);
      expect(nav.push).toHaveBeenCalledExactlyOnceWith("/teams/new-team-1");
    });
  });

  describe("失敗の後の操作", () => {
    it.each([
      ["通常の失敗", { status: "failed" }],
      ["招待コードの不一致", { status: "no-match" }],
    ] as const)(
      "%sの後に、別の区画の操作を始めると、前の失敗の文言と欄の不正を消す",
      async (_name, result) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, ({ gateway }) => {
          gateway.joinTeam.mockResolvedValue(result);
        });
        await fillAndJoin(user, "CODE");
        rig.gateway.createTeam.mockReturnValue(new Promise(() => {}));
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
      ["通常の失敗", { status: "failed" }],
      ["招待コードの不一致", { status: "no-match" }],
    ] as const)(
      "%sの後の再送で成功すると、移り、失敗の文言と欄の不正を消す",
      async (_name, failure) => {
        // Given
        const user = userEvent.setup();
        await show({}, ({ gateway }) => {
          gateway.joinTeam
            .mockResolvedValueOnce(failure)
            .mockResolvedValueOnce({ status: "ok", data: TEAM_ID });
        });
        await fillAndJoin(user, "CODE");

        // When
        await user.click(joinButton());
        await settle();

        // Then
        expect(nav.push).toHaveBeenCalledExactlyOnceWith(`/teams/${TEAM_ID}`);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText(t("noMatchFailure"))).toBeNull();
        expect(codeInput()).toHaveAttribute("aria-invalid", "false");
      },
    );
  });

  describe("作成の再送のID", () => {
    it("作成が失敗した後にもう一度押すと、同じIDで送る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ gateway }) => {
        gateway.createTeam.mockResolvedValueOnce({ status: "failed" });
      });
      await fillAndCreate(user);

      // When
      await user.click(createButton());
      await settle();

      // Then
      expect(sentIds(rig)).toEqual(["new-team-1", "new-team-1"]);
    });

    it("入力を変えて再描画しても、同じIDで送る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ gateway }) => {
        gateway.createTeam.mockResolvedValueOnce({ status: "failed" });
      });
      await fillAndCreate(user, "夜練");

      // When
      await user.type(nameInput(), "会");
      await user.click(createButton());
      await settle();

      // Then
      expect(sentIds(rig)).toEqual(["new-team-1", "new-team-1"]);
    });

    it("画面を離れて開き直すと、別のIDで送る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = renderWithTeams(
        <Toggleable>
          <TeamAddScreen />
        </Toggleable>,
        {},
        ({ gateway }) => {
          gateway.createTeam.mockResolvedValue({ status: "failed" });
        },
      );
      await settle();
      await fillAndCreate(user);
      await user.click(screen.getByRole("button", { name: "toggle" }));
      await user.click(screen.getByRole("button", { name: "toggle" }));

      // When
      await fillAndCreate(user);

      // Then
      expect(sentIds(rig)).toEqual(["new-team-1", "new-team-2"]);
    });
  });
});
