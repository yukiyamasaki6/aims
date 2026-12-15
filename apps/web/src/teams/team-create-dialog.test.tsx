import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { TeamCreateDialog } from "./team-create-dialog";
import {
  FAILED,
  offlineReply,
  renderWithTeams,
  settle,
} from "./teams-test-helpers";

const t = translatorFor("teams");
const sharedText = translatorFor("shared");
const profileText = translatorFor("profile");

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

// 応答を返さない問い合わせ。
const pending = () => new Promise<never>(() => {});

async function show(options: Options = {}, arrange?: Arrange) {
  const onOpenChange = vi.fn();
  const rig = renderWithTeams(
    <TeamCreateDialog open onOpenChange={onOpenChange} />,
    options,
    arrange,
  );
  await settle();
  return {
    ...rig,
    onOpenChange,
    reopen: async (open: boolean) => {
      rig.update(<TeamCreateDialog open={open} onOpenChange={onOpenChange} />);
      await settle();
    },
  };
}

const nameInput = () => screen.getByRole("textbox", { name: t("teamName") });
const createButton = () => screen.getByRole("button", { name: t("create") });

async function create(name = "夜練") {
  const user = userEvent.setup();
  if (name !== "") await user.type(nameInput(), name);
  await user.click(createButton());
  await settle();
}

describe("TeamCreateDialog", () => {
  it("チーム名で1回作成し、返ったIDのチームの画面へ進む", async () => {
    // Given
    const rig = await show();

    // When
    await create("夜練");

    // Then
    expect(rig.writes.create_team).toHaveBeenCalledExactlyOnceWith({
      p_name: "夜練",
    });
    expect(rig.navigation.go).toHaveBeenCalledExactlyOnceWith(
      "/teams/new-team-1",
    );
  });

  it("Escは、作成せずに閉じる指示を出す", async () => {
    // Given
    const rig = await show();
    await userEvent.type(nameInput(), "夜練");

    // When
    await userEvent.keyboard("{Escape}");

    // Then
    expect(rig.onOpenChange.mock.calls[0]?.[0]).toBe(false);
    expect(rig.writes.create_team).not.toHaveBeenCalled();
  });

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
  ])("チーム名が%sなら、送らず、入力を求める", async (_name, value) => {
    // Given
    const rig = await show();

    // When
    await create(value);

    // Then
    expect(rig.writeCount()).toBe(0);
    expect(nameInput()).toHaveAccessibleDescription(t("teamNameRequired"));
    expect(rig.navigation.go).not.toHaveBeenCalled();
  });

  it("ユーザー名の読み取りの間は、何も出さず、作成を送らない", async () => {
    // Given
    const rig = await show({}, ({ reads }) => {
      reads.userName.mockReturnValue(pending());
    });

    // Then
    expect(screen.queryByRole("textbox", { name: t("teamName") })).toBeNull();
    expect(rig.writeCount()).toBe(0);
  });

  it("ユーザー名を読めなければ、作成の代わりに再試行を出し、読めると作成の入力へ進み、作成できる", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show({}, ({ reads }) => {
      reads.userName.mockResolvedValueOnce(FAILED);
    });
    expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: t("teamName") })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: sharedText("fetchRetry") }),
    );
    await settle();

    // When
    await create();

    // Then
    expect(rig.writes.create_team).toHaveBeenCalledExactlyOnceWith({
      p_name: "夜練",
    });
  });

  describe("ユーザー名が未設定", () => {
    it("チーム名の入力より先に名前の設定を開き、設定するとチーム名の入力へ進み、作成できる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ userName: null });
      expect(screen.getByText(t("nameSetupForCreate"))).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: t("teamName") })).toBeNull();
      await user.type(
        screen.getByRole("textbox", { name: profileText("userName") }),
        "鈴木",
      );

      // When
      await user.click(
        screen.getByRole("button", { name: profileText("setupSubmit") }),
      );
      await settle();

      // Then
      expect(rig.writes.create_team).not.toHaveBeenCalled();
      await create("夜練");
      expect(rig.writes.create_team).toHaveBeenCalledExactlyOnceWith({
        p_name: "夜練",
      });
    });

    it("名前の設定を取り消すと、ダイアログを閉じ、何も送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ userName: null });

      // When
      await user.keyboard("{Escape}");
      await settle();

      // Then
      expect(rig.onOpenChange).toHaveBeenCalledWith(false);
      expect(rig.writeCount()).toBe(0);
    });
  });

  it.each([
    ["error", t("operationFailure.createTeam")],
    ["offline", sharedText("offline")],
  ] as const)(
    "作成が%sなら、理由を示して入力を保ち、画面を移らず、もう一度押せる",
    async (status, message) => {
      // Given
      const rig = await show({}, ({ writes, connectivity }) => {
        if (status === "error") writes.create_team.mockResolvedValue(FAILED);
        else {
          writes.create_team.mockImplementation(offlineReply(connectivity));
        }
      });

      // When
      await create("夜練");

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(nameInput()).not.toBeInvalid();
      expect(nameInput()).toHaveValue("夜練");
      expect(createButton()).toBeEnabled();
      expect(rig.navigation.go).not.toHaveBeenCalled();
    },
  );

  it("応答を待つ間に続けて押しても、作成は1回である", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show({}, ({ writes }) => {
      writes.create_team.mockReturnValue(pending());
    });
    await create("夜練");

    // When
    await user.click(createButton());
    await user.type(nameInput(), "{Enter}");

    // Then
    expect(createButton()).toBeDisabled();
    expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
  });
});
