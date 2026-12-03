import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { TeamResult } from "../domain/team";
import { renderWithTeams, settle } from "./teams-test-helpers";
import { UserNameEditor, UserNameGate } from "./user-name-gate";

// 経路は、差し替えると購読している部品が描き直される(本物の`usePathname`と同じ)。
const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    pathname: "/teams",
    push: vi.fn(),
    replace: vi.fn(),
    listeners,
    go(next: string) {
      this.pathname = next;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    nav.listeners.add(listener);
    return () => nav.listeners.delete(listener);
  };
  return {
    usePathname: () =>
      useSyncExternalStore(
        subscribe,
        () => nav.pathname,
        () => nav.pathname,
      ),
    useRouter: () => nav,
  };
});

const t = translatorFor("teams");

beforeEach(() => {
  nav.pathname = "/teams";
  nav.push.mockClear();
  nav.replace.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const Content = () => <div data-testid="content" />;
const content = () => screen.queryByTestId("content");
const message = () => screen.queryByText(t("userNameSetup"));
const nameInput = () => screen.queryByRole("textbox", { name: t("userName") });
const start = () => screen.getByRole("button", { name: t("userNameStart") });

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

async function show(options: Options = {}, arrange?: Arrange) {
  const rig = renderWithTeams(
    <Content />,
    { ...options, gated: true },
    arrange,
  );
  await settle();
  return rig;
}

const pending = (): Arrange => (rig) => {
  rig.gateway.userName.mockReturnValue(new Promise(() => {}));
};

describe("UserNameGate", () => {
  describe("名前の読み込み", () => {
    it("読み込みの間は、ヘッダー「チーム」と読み込み中の表示だけを出す", () => {
      // Given
      const arrange = pending();

      // When
      renderWithTeams(<Content />, { gated: true }, arrange);

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("title"),
      );
      expect(screen.getByRole("status")).toHaveTextContent(t("loading"));
      expect(content()).toBeNull();
      expect(message()).toBeNull();
      expect(nameInput()).toBeNull();
    });

    it("読み込みに失敗したら、「読み込みに失敗しました。」と再試行を出し、内容も設定の入力も出さない", async () => {
      // Given
      const arrange: Arrange = ({ gateway }) => {
        gateway.userName.mockResolvedValue({ status: "failed" });
      };

      // When
      await show({}, arrange);

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(t("loadFailed"));
      expect(screen.getByRole("button", { name: t("retry") })).toBeEnabled();
      expect(content()).toBeNull();
      expect(message()).toBeNull();
    });

    it("通信できず確認できないときは、「ネットワークに接続されていません」と再試行を出し、内容を出さない", async () => {
      // Given
      const disconnected = {
        offline: true,
        reading: { status: "unknown" },
      } as const;

      // When
      await show(disconnected);

      // Then
      expect(screen.getByText(t("offline"))).toBeInTheDocument();
      expect(screen.getByRole("button", { name: t("retry") })).toBeEnabled();
      expect(content()).toBeNull();
    });

    it("通信できるのにサインインを確認できないときは、読み込みの失敗として扱う", async () => {
      // Given
      const options = { reading: { status: "unknown" } } as const;

      // When
      await show(options);

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(t("loadFailed"));
      expect(content()).toBeNull();
    });

    it.each<[string, TeamResult<string | null>, boolean, boolean]>([
      ["内容", { status: "ok", data: "佐藤" }, true, false],
      ["設定の入力", { status: "ok", data: null }, false, true],
    ])(
      "失敗の後に再試行すると、読み直して%sを出す",
      async (_name, next, hasContent, hasForm) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, ({ gateway }) => {
          gateway.userName.mockResolvedValueOnce({ status: "failed" });
          gateway.userName.mockResolvedValue(next);
        });

        // When
        await user.click(screen.getByRole("button", { name: t("retry") }));
        await settle();

        // Then
        expect(rig.gateway.userName).toHaveBeenCalledTimes(2);
        expect(content() !== null).toBe(hasContent);
        expect(nameInput() !== null).toBe(hasForm);
      },
    );
  });

  describe("名前の状態", () => {
    it("名前を決めていなければ、ヘッダー「チーム」とメッセージ、空の通常の入力欄、「交流を開始」だけを出し、内容を出さない", async () => {
      // Given
      const unnamed = { userName: null };

      // When
      await show(unnamed);

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("title"),
      );
      expect(message()).toBeInTheDocument();
      expect(nameInput()).toHaveValue("");
      expect(nameInput()?.tagName).toBe("INPUT");
      expect(start()).toBeEnabled();
      expect(screen.getAllByRole("button")).toEqual([start()]);
      expect(content()).toBeNull();
    });

    it("名前を決めていれば、内容を出し、メッセージ、入力欄、ボタンを出さない", async () => {
      // Given
      const named = { userName: "佐藤" };

      // When
      await show(named);

      // Then
      expect(content()).toBeInTheDocument();
      expect(message()).toBeNull();
      expect(nameInput()).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("文言が、要件の文字列と一致する", () => {
      // Given

      // When
      const texts = [
        t("userNameSetup"),
        t("userNameStart"),
        t("operationFailure.rename"),
        t("offline"),
      ];

      // Then
      expect(texts).toEqual([
        "チームに参加するにはユーザー名を設定してください",
        "交流を開始",
        "変更に失敗しました。",
        "ネットワークに接続されていません",
      ]);
    });
  });

  describe("子へ渡す名前", () => {
    // 子が名前を読むことは、一覧の画面のユーザー名の表示で確かめる。
    const editorButton = (name: string) =>
      screen.getByRole("button", { name: t("userNameEditNamed", { name }) });

    it("保存済みの名前を、子へ渡す", async () => {
      // Given
      const named = { userName: "佐藤" };

      // When
      renderWithTeams(<UserNameEditor />, { ...named, gated: true });
      await settle();

      // Then
      expect(editorButton("佐藤")).toBeInTheDocument();
    });

    it("設定で保存した名前を、読み直さずに子へ渡す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = renderWithTeams(<UserNameEditor />, {
        userName: null,
        gated: true,
      });
      await settle();
      await user.type(
        screen.getByRole("textbox", { name: t("userName") }),
        "鈴木",
      );

      // When
      await user.click(start());
      await settle();

      // Then
      expect(editorButton("鈴木")).toBeInTheDocument();
      expect(rig.gateway.userName).toHaveBeenCalledTimes(1);
    });
  });

  describe("読み直し", () => {
    // ゲートの下で子を差し替えるボタンと、ゲートごと外すボタン。
    function Harness() {
      const [gated, setGated] = useState(true);
      const [child, setChild] = useState("first");
      return (
        <>
          <button type="button" onClick={() => setChild("second")}>
            switch
          </button>
          <button type="button" onClick={() => setGated((on) => !on)}>
            toggle
          </button>
          {gated && (
            <UserNameGate>
              <p data-testid="child">{child}</p>
            </UserNameGate>
          )}
        </>
      );
    }

    it("同じゲートの下で子を差し替えても、名前を読み直さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = renderWithTeams(<Harness />);
      await settle();

      // When
      await user.click(screen.getByRole("button", { name: "switch" }));
      await settle();

      // Then
      expect(screen.getByTestId("child")).toHaveTextContent("second");
      expect(rig.gateway.userName).toHaveBeenCalledTimes(1);
    });

    it("ゲートを離れて戻ると、名前を読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = renderWithTeams(<Harness />);
      await settle();

      // When
      await user.click(screen.getByRole("button", { name: "toggle" }));
      await user.click(screen.getByRole("button", { name: "toggle" }));
      await settle();

      // Then
      expect(rig.gateway.userName).toHaveBeenCalledTimes(2);
    });
  });
});

describe("ユーザー名の設定", () => {
  const unnamed = { userName: null };

  async function typeName(
    user: ReturnType<typeof userEvent.setup>,
    text: string,
  ) {
    const field = nameInput();
    if (!field) throw new Error("設定の入力がありません。");
    await user.type(field, text);
  }

  // 更新が終わらない状態で、名前を入れて送る。
  async function sendPending(user: ReturnType<typeof userEvent.setup>) {
    const update = Promise.withResolvers<TeamResult>();
    const rig = await show(unnamed, ({ gateway }) => {
      gateway.updateUserName.mockReturnValue(update.promise);
    });
    await typeName(user, "佐藤");
    await user.click(start());
    return { rig, update };
  }

  it("名前を入れて「交流を開始」を押すと、入力どおりに保存し、内容を出して、メッセージ、入力欄、ボタンを消す。読み直さない", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show(unnamed);
    await typeName(user, " 佐藤 ");

    // When
    await user.click(start());
    await settle();

    // Then
    expect(rig.gateway.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      " 佐藤 ",
    );
    expect(content()).toBeInTheDocument();
    expect(message()).toBeNull();
    expect(nameInput()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(rig.gateway.userName).toHaveBeenCalledTimes(1);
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
    expect(rig.gateway.updateUserName).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "佐藤",
    );
    expect(content()).toBeInTheDocument();
  });

  it("送っている間は、メッセージ、入力欄、ボタンを変えず、ボタンだけを押せなくし、処理中の印と内容を出さない", async () => {
    // Given
    const user = userEvent.setup();
    await show(unnamed, ({ gateway }) => {
      gateway.updateUserName.mockReturnValue(new Promise(() => {}));
    });
    await typeName(user, "佐藤");

    // When
    await user.click(start());

    // Then
    expect(message()).toBeInTheDocument();
    expect(nameInput()).toHaveValue("佐藤");
    expect(nameInput()).toBeEnabled();
    expect(start()).toBeDisabled();
    expect(screen.queryByRole("status")).toBeNull();
    expect(content()).toBeNull();
  });

  it("送っている間に、もう一度押しても、Enterを押しても、送るのは1回のままである", async () => {
    // Given
    const user = userEvent.setup();
    const { rig } = await sendPending(user);

    // When
    await user.click(start());
    await user.keyboard("{Enter}");

    // Then
    expect(rig.gateway.updateUserName).toHaveBeenCalledTimes(1);
  });

  it("空のまま押しても、送らず、表示も変えず、失敗の文言を出さず、ボタンを押せなくしない", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show(unnamed);

    // When
    await user.click(start());
    await settle();

    // Then
    expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
    expect(message()).toBeInTheDocument();
    expect(nameInput()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(start()).toBeEnabled();
    expect(content()).toBeNull();
  });

  describe("失敗", () => {
    it.each<[string, TeamResult, string]>([
      ["失敗", { status: "failed" }, t("operationFailure.rename")],
      ["通信できない", { status: "offline" }, t("offline")],
    ])(
      "更新が%sなら、文言を出し、入力を残し、内容を出さず、もう一度押せる",
      async (_name, result, text) => {
        // Given
        const user = userEvent.setup();
        await show(unnamed, ({ gateway }) => {
          gateway.updateUserName.mockResolvedValue(result);
        });
        await typeName(user, "佐藤");

        // When
        await user.click(start());
        await settle();

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(text);
        // 画面の全体の失敗は、「交流を開始」のボタンの下(文書順で後)に出る。
        expect(
          start().compareDocumentPosition(screen.getByRole("alert")) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(nameInput()).toHaveValue("佐藤");
        expect(content()).toBeNull();
        expect(start()).toBeEnabled();
      },
    );

    it("送る直前に通信が切れていれば、「ネットワークに接続されていません」を出し、更新を呼ばず、入力を残す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show(unnamed);
      await typeName(user, "佐藤");
      rig.connectivity.goOffline();

      // When
      await user.click(start());
      await settle();

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(t("offline"));
      expect(
        start().compareDocumentPosition(screen.getByRole("alert")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
      expect(nameInput()).toHaveValue("佐藤");
      expect(content()).toBeNull();
    });

    it("通信できるのにサインインを確認できないときは、失敗の文言を出し、更新を呼ばず、入力を残す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show(unnamed);
      await typeName(user, "佐藤");
      rig.session.reading = { status: "unknown" };

      // When
      await user.click(start());
      await settle();

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        t("operationFailure.rename"),
      );
      expect(rig.gateway.updateUserName).not.toHaveBeenCalled();
      expect(nameInput()).toHaveValue("佐藤");
    });

    it("打ち切り(10,000ms)で失敗になったら、文言を出し、ボタンを押せる状態に戻し、入力を残す", async () => {
      // Given
      const user = userEvent.setup();
      const { rig } = await sendPending(user);

      // When
      await act(() => rig.clock.advanceAsync(10_000));

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        t("operationFailure.rename"),
      );
      expect(start()).toBeEnabled();
      expect(nameInput()).toHaveValue("佐藤");
    });
  });

  describe("失敗の後の再送", () => {
    async function afterFailure(user: ReturnType<typeof userEvent.setup>) {
      const rig = await show(unnamed, ({ gateway }) => {
        gateway.updateUserName.mockResolvedValueOnce({ status: "failed" });
      });
      await typeName(user, "佐藤");
      await user.click(start());
      await settle();
      return rig;
    }

    it("もう一度送るときに、前の失敗の文言を消す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await afterFailure(user);
      rig.gateway.updateUserName.mockReturnValue(new Promise(() => {}));

      // When
      await user.click(start());

      // Then
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("もう一度送って成功したら、内容を出す", async () => {
      // Given
      const user = userEvent.setup();
      await afterFailure(user);

      // When
      await user.click(start());
      await settle();

      // Then
      expect(content()).toBeInTheDocument();
      expect(nameInput()).toBeNull();
    });
  });

  it("送っている間に外れて、後で結果が届いても、警告を出さない", async () => {
    // Given
    const user = userEvent.setup();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const { rig, update } = await sendPending(user);
    rig.unmount();

    // When
    await act(async () => {
      update.resolve({ status: "failed" });
    });

    // Then
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe("UserNameGate の経路", () => {
  const UuidPath = "/teams/123e4567-e89b-12d3-a456-426614174000";

  describe("読み込み中のスケルトン", () => {
    it.each([
      ["/teams", "user-name-skeleton"],
      [UuidPath, "member-skeleton-row"],
      ["/teams/new", "team-add-skeleton-section"],
    ])(
      "経路が%sのときは、その画面の形のスケルトンと読み上げを出し、子と設定を出さない",
      (pathname, testId) => {
        // Given
        nav.pathname = pathname;

        // When
        renderWithTeams(<Content />, { gated: true }, pending());

        // Then
        expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
        expect(screen.getAllByTestId(testId).length).toBeGreaterThan(0);
        expect(content()).toBeNull();
        expect(message()).toBeNull();
      },
    );

    it("追加の画面の経路では、「戻る」と見出し「チームに参加」のヘッダーを出す", () => {
      // Given
      nav.pathname = "/teams/new";

      // When
      renderWithTeams(<Content />, { gated: true }, pending());

      // Then
      expect(screen.getByRole("link", { name: t("back") })).toHaveAttribute(
        "href",
        "/teams",
      );
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        t("addTeam"),
      );
    });
  });

  describe("名前を決めていない利用者の移動", () => {
    it.each(["/teams", UuidPath])(
      "経路が%sなら、設定を出し、追加の画面へ置き換えで1回だけ移す",
      async (pathname) => {
        // Given
        nav.pathname = pathname;

        // When
        await show({ userName: null });

        // Then
        expect(message()).toBeInTheDocument();
        expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/teams/new");
        expect(nav.push).not.toHaveBeenCalled();
      },
    );

    it("経路が追加の画面なら、設定を出し、移さない", async () => {
      // Given
      nav.pathname = "/teams/new";

      // When
      await show({ userName: null });

      // Then
      expect(message()).toBeInTheDocument();
      expect(nav.replace).not.toHaveBeenCalled();
    });

    it.each(["/teams", "/teams/new", UuidPath])(
      "名前を決めている利用者は、経路が%sでも、子を出し、移さない",
      async (pathname) => {
        // Given
        nav.pathname = pathname;

        // When
        await show({ userName: "佐藤" });

        // Then
        expect(content()).toBeInTheDocument();
        expect(nav.replace).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["failed", { status: "failed" }],
      ["offline", { status: "offline" }],
    ] as const)(
      "読み込みが%sの間は移さず、再試行で名前がnullと分かったときに移す",
      async (_name, result) => {
        // Given
        const user = userEvent.setup();
        await show({ userName: null }, ({ gateway }) => {
          gateway.userName.mockResolvedValueOnce(result);
        });
        expect(nav.replace).not.toHaveBeenCalled();

        // When
        await user.click(screen.getByRole("button", { name: t("retry") }));
        await settle();

        // Then
        expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/teams/new");
      },
    );

    it("入力した後に経路が追加の画面へ替わっても、設定は描き直されず、入力が残る", async () => {
      // Given
      const user = userEvent.setup();
      await show({ userName: null });
      await user.type(nameInput() as HTMLElement, "佐藤");
      const input = nameInput();

      // When
      await act(async () => nav.go("/teams/new"));

      // Then
      expect(nameInput()).toBe(input);
      expect(nameInput()).toHaveValue("佐藤");
      expect(nav.replace).toHaveBeenCalledTimes(1);
    });

    it("追加の画面で設定に成功すると、設定が消えて子が出る。元の経路へは移さず、置き換えは初めの1回だけである", async () => {
      // Given
      const user = userEvent.setup();
      nav.pathname = "/teams/new";
      await show({ userName: null });
      await user.type(nameInput() as HTMLElement, "佐藤");

      // When
      await user.click(start());
      await settle();

      // Then
      expect(content()).toBeInTheDocument();
      expect(message()).toBeNull();
      expect(nav.replace).not.toHaveBeenCalled();
    });
  });
});
