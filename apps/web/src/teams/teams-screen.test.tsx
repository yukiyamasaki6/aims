import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DbResponse } from "@/server";
import { TeamsScreen } from "./teams-screen";
import {
  FAILED,
  offlineReply,
  ok,
  renderWithTeams,
  settle,
  teamWith,
} from "./teams-test-helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/teams",
}));

const t = translatorFor("teams");
const profileText = translatorFor("profile");
const invitationText = translatorFor("invitation");
const sharedText = translatorFor("shared");

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];
type User = ReturnType<typeof userEvent.setup>;

async function show(options: Options = {}, arrange?: Arrange) {
  const rig = renderWithTeams(<TeamsScreen />, options, arrange);
  await settle();
  return rig;
}

// 応答を、テストが後で解決する口。
function deferredReply() {
  const reply = Promise.withResolvers<DbResponse>();
  return { resolve: reply.resolve, mock: () => reply.promise };
}

const codeInput = () =>
  screen.getByRole("textbox", { name: invitationText("codeLabel") });
const nameInput = () => screen.getByRole("textbox", { name: t("teamName") });
const joinButton = () =>
  screen.getByRole("button", { name: invitationText("join") });
const createButton = () => screen.getByRole("button", { name: t("create") });
const nameSetup = () =>
  screen.queryByRole("dialog", { name: profileText("setupTitle") });

async function create(user: User, name = "夜練") {
  if (name !== "") await user.type(nameInput(), name);
  await user.click(createButton());
  await settle();
}

async function decideName(user: User) {
  await user.type(
    screen.getByRole("textbox", { name: profileText("userName") }),
    "鈴木",
  );
  await user.click(
    screen.getByRole("button", { name: profileText("setupSubmit") }),
  );
  await settle();
}

describe("TeamsScreen", () => {
  describe("表示", () => {
    it("「チームに参加」の見出しと、招待コードとチーム名の欄を、ダイアログを開かずに出し、所属するチームは出さず読まない", async () => {
      // Given
      const joined = { teams: [teamWith("admin")] };

      // When
      const rig = await show(joined);

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "チームに参加",
      );
      expect(codeInput()).toBeVisible();
      expect(nameInput()).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText("朝練")).toBeNull();
      expect(screen.queryByRole("link")).toBeNull();
      expect(rig.reads.teams).not.toHaveBeenCalled();
    });

    it("メンバー同士がラウンドを閲覧できることを、2つの欄より先に示す", async () => {
      // Given

      // When
      await show();

      // Then
      const note = screen.getByText(
        "チームメンバーは、互いにラウンドを閲覧できます",
      );
      for (const input of [codeInput(), nameInput()]) {
        expect(
          note.compareDocumentPosition(input) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
    });

    it("ユーザー名が未設定でも、開いただけでは名前の設定を出さない", async () => {
      // Given
      const unnamed = { userName: null };

      // When
      await show(unnamed);

      // Then
      expect(nameSetup()).toBeNull();
    });
  });

  describe("既存のチームに参加", () => {
    it("ユーザー名が未設定でも、入力のままのコードの参加の画面へ1回進み、照会も書き込みもしない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ userName: null });
      await user.type(codeInput(), "abcd-oil1-2345");

      // When
      await user.click(joinButton());
      await settle();

      // Then
      expect(rig.browser.navigation.go).toHaveBeenCalledExactlyOnceWith(
        "/teams/join?invite=abcd-oil1-2345",
      );
      expect(nameSetup()).toBeNull();
      expect(rig.reads.lookup_team_invite).not.toHaveBeenCalled();
      expect(rig.writeCount()).toBe(0);
    });

    it("コードが空なら、進まず、入力を求める", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();

      // When
      await user.click(joinButton());

      // Then
      expect(rig.browser.navigation.go).not.toHaveBeenCalled();
      expect(codeInput()).toHaveAccessibleDescription(
        invitationText("codeRequired"),
      );
    });
  });

  describe("新しくチームを作成", () => {
    it("チーム名で1回作成し、返ったIDのチームの画面へ履歴を積んで進む", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show();

      // When
      await create(user);

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledExactlyOnceWith({
        p_name: "夜練",
      });
      expect(rig.navigation.go).toHaveBeenCalledExactlyOnceWith(
        "/teams/new-team-1",
      );
      expect(rig.navigation.replace).not.toHaveBeenCalled();
    });

    it.each([
      ["空", ""],
      ["空白だけ", "   "],
    ])(
      "チーム名が%sなら、ユーザー名が未設定でも、送らず名前の設定も出さず、入力を求める",
      async (_name, value) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({ userName: null });

        // When
        await create(user, value);

        // Then
        expect(rig.writeCount()).toBe(0);
        expect(nameSetup()).toBeNull();
        expect(nameInput()).toHaveAccessibleDescription(t("teamNameRequired"));
      },
    );

    it.each<[string, (user: User) => Promise<void>, number, number]>([
      ["決めると、次の1回で作成する", decideName, 0, 1],
      [
        "閉じると、次は設定を再び出す",
        async (user) => {
          await user.keyboard("{Escape}");
          await settle();
        },
        1,
        0,
      ],
    ])(
      "ユーザー名が未設定で作成すると、作成せず名前の設定を出し、%s(チーム名は残る)",
      async (_name, answer, dialogs, creations) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({ userName: null });
        await create(user);
        expect(nameSetup()).toHaveTextContent(t("nameSetupForCreate"));
        expect(rig.writes.create_team).not.toHaveBeenCalled();
        await answer(user);
        expect(nameSetup()).toBeNull();
        expect(rig.writes.create_team).not.toHaveBeenCalled();
        expect(nameInput()).toHaveValue("夜練");

        // When
        await user.click(createButton());
        await settle();

        // Then
        expect(screen.queryAllByRole("dialog")).toHaveLength(dialogs);
        expect(rig.writes.create_team).toHaveBeenCalledTimes(creations);
      },
    );

    it.each<[string, Arrange, string]>([
      [
        "error",
        ({ reads }) => {
          reads.userName.mockResolvedValue(FAILED);
        },
        t("operationFailure.createTeam"),
      ],
      [
        "offline",
        ({ reads, connectivity }) => {
          reads.userName.mockImplementation(offlineReply(connectivity));
        },
        sharedText("offline"),
      ],
    ])(
      "ユーザー名の確認が%sなら、送らず、理由を示し、チーム名を残す",
      async (_name, arrange, message) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, arrange);

        // When
        await create(user);

        // Then
        expect(rig.writes.create_team).not.toHaveBeenCalled();
        expect(screen.getByText(message)).toBeInTheDocument();
        expect(nameInput()).toHaveValue("夜練");
      },
    );

    it("ユーザー名の確認中に重ねて押しても、作成は1回である", async () => {
      // Given
      const user = userEvent.setup();
      const name = deferredReply();
      const rig = await show({}, ({ reads }) => {
        reads.userName.mockImplementation(name.mock);
      });
      await create(user);

      // When
      await user.click(createButton());
      name.resolve(ok({ name: "佐藤" }));
      await settle();

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
    });

    it("作成の応答を待つ間に重ねて押しても、作成は1回である", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show({}, ({ writes }) => {
        writes.create_team.mockReturnValue(new Promise<never>(() => {}));
      });
      await create(user);

      // When
      await user.click(createButton());
      await settle();

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["error", t("operationFailure.createTeam")],
      ["offline", sharedText("offline")],
    ] as const)(
      "作成が%sなら、理由を示し、画面を移らず、チーム名を残す",
      async (status, message) => {
        // Given
        const user = userEvent.setup();
        const rig = await show({}, ({ writes, connectivity }) => {
          if (status === "error") writes.create_team.mockResolvedValue(FAILED);
          else {
            writes.create_team.mockImplementation(offlineReply(connectivity));
          }
        });

        // When
        await create(user);

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(message);
        expect(rig.navigation.go).not.toHaveBeenCalled();
        expect(nameInput()).toHaveValue("夜練");
      },
    );

    it("応答の前に画面が外れたら、成功しても画面を移らない", async () => {
      // Given
      const user = userEvent.setup();
      const reply = deferredReply();
      const rig = await show({}, ({ writes }) => {
        writes.create_team.mockImplementation(reply.mock);
      });
      await create(user);

      // When
      rig.update(null);
      reply.resolve(ok("new-team-1"));
      await settle();

      // Then
      expect(rig.writes.create_team).toHaveBeenCalledTimes(1);
      expect(rig.navigation.go).not.toHaveBeenCalled();
      expect(rig.navigation.replace).not.toHaveBeenCalled();
    });

    it.each<[string, DbResponse, { p_name: string }[][]]>([
      [
        "名前ありを返すと、入力した名前で作成し、画面は移らない",
        ok({ name: "佐藤" }),
        [[{ p_name: "夜練" }]],
      ],
      ["未設定を返すと、作成せず、画面を移らない", ok({ name: null }), []],
      ["失敗を返すと、作成せず、画面を移らない", FAILED, []],
    ])(
      "ユーザー名の確認中に画面が外れ、確認が%s",
      async (_name, response, calls) => {
        // Given
        const user = userEvent.setup();
        const name = deferredReply();
        const rig = await show({}, ({ reads }) => {
          reads.userName.mockImplementation(name.mock);
        });
        await create(user);

        // When
        rig.update(null);
        name.resolve(response);
        await settle();

        // Then
        expect(rig.writes.create_team.mock.calls).toEqual(calls);
        expect(rig.navigation.go).not.toHaveBeenCalled();
        expect(rig.navigation.replace).not.toHaveBeenCalled();
      },
    );
  });
});
