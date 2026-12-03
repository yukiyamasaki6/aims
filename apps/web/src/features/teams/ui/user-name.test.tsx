import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { TeamResult } from "../domain/team";
import { renderWithTeams, settle } from "./teams-test-helpers";
import { UserNameEditor, UserNameSetupForm, useUserName } from "./user-name";

const t = translatorFor("teams");

afterEach(() => {
  vi.restoreAllMocks();
});

// 名前を決めていなければ設定を、決めていれば内容を出す画面。読み込み中と失敗は何も出さない。
function Screen() {
  const { result, userName, changeUserName } = useUserName();
  if (result?.status !== "ok") return null;
  return userName === null ? (
    <UserNameSetupForm changeUserName={changeUserName} />
  ) : (
    <>
      <div data-testid="content" />
      <UserNameEditor userName={userName} changeUserName={changeUserName} />
    </>
  );
}

const content = () => screen.queryByTestId("content");
const message = () => screen.queryByText(t("userNameSetup"));
const nameInput = () => screen.queryByRole("textbox", { name: t("userName") });
const start = () => screen.getByRole("button", { name: t("userNameStart") });

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

async function show(options: Options = {}, arrange?: Arrange) {
  const rig = renderWithTeams(<Screen />, options, arrange);
  await settle();
  return rig;
}

describe("useUserName", () => {
  it("名前を決めていなければ、メッセージ、空の通常の入力欄、「交流を開始」だけを出し、内容を出さない", async () => {
    // Given
    const unnamed = { userName: null };

    // When
    await show(unnamed);

    // Then
    expect(message()).toBeInTheDocument();
    expect(nameInput()).toHaveValue("");
    expect(nameInput()?.tagName).toBe("INPUT");
    expect(start()).toBeEnabled();
    expect(screen.getAllByRole("button")).toEqual([start()]);
    expect(content()).toBeNull();
  });

  it("名前を決めていれば、内容を出し、メッセージとボタンを出さず、保存済みの名前を編集の部品へ渡す", async () => {
    // Given
    const named = { userName: "佐藤" };

    // When
    await show(named);

    // Then
    expect(content()).toBeInTheDocument();
    expect(message()).toBeNull();
    expect(
      screen.getByRole("button", {
        name: t("userNameEditNamed", { name: "佐藤" }),
      }),
    ).toBeInTheDocument();
  });

  it("設定で保存した名前を、読み直さずに編集の部品へ渡す", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show({ userName: null });
    await user.type(nameInput() as HTMLElement, "鈴木");

    // When
    await user.click(start());
    await settle();

    // Then
    expect(
      screen.getByRole("button", {
        name: t("userNameEditNamed", { name: "鈴木" }),
      }),
    ).toBeInTheDocument();
    expect(rig.gateway.userName).toHaveBeenCalledTimes(1);
  });

  it("読み込みの間は、何も出さない", () => {
    // Given
    const arrange: Arrange = ({ gateway }) => {
      gateway.userName.mockReturnValue(new Promise(() => {}));
    };

    // When
    renderWithTeams(<Screen />, {}, arrange);

    // Then
    expect(message()).toBeNull();
    expect(content()).toBeNull();
  });

  it("文言が、要件の文字列と一致する", () => {
    // Given

    // When
    const texts = [
      t("userNameSetup"),
      t("userNameStart"),
      t("userNamePlaceholder"),
      t("operationFailure.rename"),
      t("offline"),
    ];

    // Then
    expect(texts).toEqual([
      "チームに参加するにはユーザー名を設定してください",
      "交流を開始",
      "ユーザー名を設定してください",
      "変更に失敗しました。",
      "ネットワークに接続されていません",
    ]);
  });
});

describe("UserNameSetupForm", () => {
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
    expect(
      screen.queryByRole("button", { name: t("userNameStart") }),
    ).toBeNull();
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
