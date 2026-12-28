import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { teamPath } from "@/routes";
import type { DbResponse } from "@/server";
import { TeamScreen } from "./team-screen";
import {
  FAILED,
  type FakeTeam,
  offlineReply,
  ok,
  renderWithTeams,
  SOLE_ADMIN_REFUSAL,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

const t = translatorFor("teams");
const sharedText = translatorFor("shared");

type User = ReturnType<typeof userEvent.setup>;
type Role = "admin" | "member";
type Arrange = Parameters<typeof renderWithTeams>[2];

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

beforeEach(() => {
  nav.pathname = teamPath(TEAM_ID);
  window.history.replaceState(null, "", teamPath(TEAM_ID));
});

// 応答を返さない問い合わせ。
const pending = () => new Promise<never>(() => {});

async function show(
  role: Role = "admin",
  overrides: Partial<FakeTeam> = {},
  arrange?: Arrange,
) {
  const rig = renderWithTeams(
    <TeamScreen />,
    { teams: [teamWith(role, overrides)], path: teamPath(TEAM_ID) },
    arrange,
  );
  await settle();
  return rig;
}

// 管理者が2人(佐藤、鈴木)のチーム。
const bothAdmins: Partial<FakeTeam> = {
  members: [
    { userId: "user-1", name: "佐藤", role: "admin" },
    { userId: "user-2", name: "鈴木", role: "admin" },
  ],
};
// 3人目の田中(メンバー)を足したチーム。
const threeMembers: Partial<FakeTeam> = {
  members: [
    { userId: "user-1", name: "佐藤", role: "admin" },
    { userId: "user-2", name: "鈴木", role: "member" },
    { userId: "user-3", name: "田中", role: "member" },
  ],
};
// 管理者が自分1人のチーム。
const soleAdmin: Partial<FakeTeam> = {
  members: [
    { userId: "user-1", name: "佐藤", role: "admin" },
    { userId: "user-2", name: "鈴木", role: "member" },
  ],
};

const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });

// メンバーの行。
function row(name: string) {
  const found = screen
    .getAllByRole("listitem")
    .find((item) => item.textContent?.startsWith(name));
  if (!found) throw new Error(`member row not found: ${name}`);
  return found;
}

// 行の権限の選択欄。今の権限を表示していることも確かめる。
const roleButton = (name: string, role: Role) => {
  const select = within(row(name)).getByRole("combobox", {
    name: t("memberRoleLabel"),
  });
  expect(select).toHaveTextContent(t(`memberRole.${role}`));
  return select;
};
const queryRoleButton = (name: string) =>
  within(row(name)).queryByRole("combobox");
// 行の「チームから除外」のメニューのトリガー。
const menuButton = (name: string) =>
  within(row(name)).getByRole("button", { name: t("memberMenuLabel") });
const queryMenuButton = (name: string) =>
  within(row(name)).queryByRole("button", { name: t("memberMenuLabel") });
// 見出しの中の、チーム名の編集のボタン。その名前を表示しているときだけ返す。
const nameEditor = (name = "朝練") =>
  within(screen.getByRole("heading", { level: 1 })).queryByRole("button", {
    name,
  });
const confirmButton = () => screen.getByTestId("confirm-dialog-confirm");
const cancelButton = () => screen.getByTestId("confirm-dialog-cancel");
// 区画(見出しを持つ`section`)。
const region = (name: string) => {
  const section = screen
    .getByRole("heading", { level: 2, name })
    .closest("section");
  if (!section) throw new Error(`section not found: ${name}`);
  return section;
};
// ヘッダーの招待のボタン。
const inviteButton = () => screen.queryByRole("button", { name: t("invite") });
const nameInput = () => screen.getByRole("textbox", { name: t("teamName") });
const saveName = () => button(sharedText("nameSave"));
const closeButton = () => screen.getByRole("button", { name: t("close") });
// 失敗・拒否のダイアログ(文言と「閉じる」だけを持ち、確認の確定とやめるを持たない)。
function expectNoticeDialog(text: string) {
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent(text);
  expect(within(dialog).getByRole("button", { name: t("close") })).toBe(
    closeButton(),
  );
  expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
  expect(screen.queryByTestId("confirm-dialog-cancel")).toBeNull();
  // 通知の置き場所は1か所だけ。
  expect(screen.getAllByText(text)).toHaveLength(1);
  expect(screen.queryByRole("alert")).toBeNull();
}

async function chooseRole(user: User, name: string, from: Role, to: Role) {
  await user.click(roleButton(name, from));
  await user.click(
    await screen.findByRole("option", { name: t(`memberRole.${to}`) }),
  );
  await settle();
}

async function removeMember(user: User, name: string) {
  await user.click(menuButton(name));
  await user.click(
    await screen.findByRole("menuitem", { name: t("removeMember") }),
  );
  await settle();
}

async function leave(user: User) {
  await user.click(button(t("leaveTeam")));
  await user.click(confirmButton());
  await settle();
}

async function deleteTeam(user: User) {
  await user.click(button(t("deleteTeam")));
  await user.click(confirmButton());
  await settle();
}

type Write = (args: never) => Promise<DbResponse>;

// 次の1回の書き込みの応答を止める。`ok()`で解くと偽のサーバーへ反映し、失敗で解くと反映しない。
function holdOnce(write: object) {
  const mock = write as ReturnType<typeof vi.fn<Write>>;
  const release = Promise.withResolvers<DbResponse>();
  const apply = mock.getMockImplementation() as Write;
  mock.mockImplementationOnce(async (args) => {
    const reply = await release.promise;
    return reply.error ? reply : apply(args);
  });
  return {
    reply: async (response: DbResponse) => {
      await act(async () => release.resolve(response));
      await settle();
    },
  };
}

// ダイアログの下に隠れた行も含めて探す。
function hiddenRow(name: string) {
  const found = screen
    .getAllByRole("listitem", { hidden: true })
    .find((item) => item.textContent?.startsWith(name));
  if (!found) throw new Error(`member row not found: ${name}`);
  return found;
}

// 自分の行で「メンバー」を選び、確認のダイアログを開く。
async function chooseSelfMember(user: User) {
  await user.click(roleButton("佐藤", "admin"));
  await user.click(
    await screen.findByRole("option", { name: t("memberRole.member") }),
  );
}

async function demoteSelf(user: User) {
  await chooseSelfMember(user);
  await user.click(confirmButton());
  await settle();
}

// チームの名前を押し、開いたダイアログで変えて保存する。
async function renameTeam(user: User, name: string, from = "朝練") {
  await user.click(nameEditor(from) as HTMLElement);
  await user.clear(nameInput());
  if (name !== "") await user.type(nameInput(), name);
  await user.click(saveName());
  await settle();
}

describe("TeamScreen", () => {
  describe("読み込み", () => {
    it("結果が届くまでは、ヘッダーだけを出し、内容も操作も出さない", () => {
      // Given
      const arrange: Arrange = ({ reads }) => {
        reads.team.mockReturnValue(pending());
      };

      // When
      renderWithTeams(<TeamScreen />, { path: teamPath(TEAM_ID) }, arrange);

      // Then
      expect(screen.getByRole("banner")).toBeInTheDocument();
      expect(screen.queryByText(t("members"))).toBeNull();
      expect(queryButton(t("leaveTeam"))).toBeNull();
      expect(queryButton(t("deleteTeam"))).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("URLのIDのチームを読み、チームの名前を見出しにして、メンバーを表示する", async () => {
      // Given

      // When
      const rig = await show("member");

      // Then
      expect(rig.reads.team).toHaveBeenCalledExactlyOnceWith(TEAM_ID);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "朝練",
      );
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(screen.queryByRole("link", { name: t("back") })).toBeNull();
    });

    it("所属していないなどで行が無いチームは、「チームが見つかりません。」を出し、戻る操作を置かない(文言)", async () => {
      // Given

      // When
      renderWithTeams(<TeamScreen />, { path: teamPath(TEAM_ID) });
      await settle();

      // Then
      expect(screen.getByText("チームが見つかりません。")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "戻る" })).toBeNull();
      expect(screen.queryAllByRole("button")).toEqual([]);
    });

    it("取得の失敗は、失敗の文言と再試行を出し、戻る操作と内容を出さない(文言)", async () => {
      // Given
      const arrange: Arrange = ({ reads }) => {
        reads.team.mockResolvedValue(FAILED);
      };

      // When
      await show("admin", {}, arrange);

      // Then
      expect(screen.getByText("読み込みに失敗しました。")).toBeInTheDocument();
      expect(button(sharedText("fetchRetry"))).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "戻る" })).toBeNull();
      expect(screen.queryAllByRole("listitem")).toEqual([]);
    });

    it("再試行の応答を待つ間は、失敗の文を残して再試行を処理中にし、届くと内容を出す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member", {}, ({ reads }) => {
        reads.team.mockResolvedValueOnce(FAILED);
      });
      const release = Promise.withResolvers<void>();
      const read = rig.reads.team.getMockImplementation();
      rig.reads.team.mockImplementationOnce(async (teamId) => {
        await release.promise;
        return (read as NonNullable<typeof read>)(teamId);
      });
      await user.click(button(sharedText("fetchRetry")));
      expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
      expect(button(sharedText("fetchRetry"))).toBeDisabled();

      // When
      release.resolve();
      await settle();

      // Then
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "朝練",
      );
      expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
    });
  });

  describe("チームの名前の編集", () => {
    it("メンバーには、チームの名前は文字だけで、ボタンでも入力欄でもない", async () => {
      // Given

      // When
      await show("member");

      // Then
      const heading = screen.getByRole("heading", { level: 1 });
      expect(heading).toHaveTextContent("朝練");
      expect(nameEditor()).toBeNull();
      expect(within(heading).queryByRole("button")).toBeNull();
    });

    it("名前を押してダイアログで保存すると、その名前で1回変更し、読み直して新しい名前を表示して閉じる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await renameTeam(user, "夜練");

      // Then
      expect(rig.writes.rename_team).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_name: "夜練",
      });
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      expect(nameEditor("夜練")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("保存した後、読み直しが終わるまで、古い名前へ戻らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const reload = Promise.withResolvers<never>();
      rig.reads.team.mockImplementationOnce(() => reload.promise as never);

      // When
      await renameTeam(user, "夜練");

      // Then
      expect(nameEditor("夜練")).toBeInTheDocument();
      expect(nameEditor("朝練")).toBeNull();
    });

    it.each([
      ["空", ""],
      ["空白だけ", "   "],
    ])(
      "%sにして保存すると、送らず、ダイアログを開いたまま名前を求める",
      async (_state, value) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin");

        // When
        await renameTeam(user, value);

        // Then
        expect(rig.writes.rename_team).not.toHaveBeenCalled();
        expect(nameInput()).toHaveAccessibleDescription(t("teamNameRequired"));
      },
    );

    it.each([
      ["error", t("operationFailure.rename")],
      ["offline", sharedText("offline")],
    ] as const)("変更が%sなら、その理由を示す", async (status, message) => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ writes, connectivity }) => {
        if (status === "error") {
          writes.rename_team.mockResolvedValue(FAILED);
        } else {
          writes.rename_team.mockImplementation(offlineReply(connectivity));
        }
      });

      // When
      await renameTeam(user, "夜練");

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(message);
    });
  });

  describe("招待の入口", () => {
    it("管理者には、ヘッダーに「チームに招待」を出し、本文に招待コードを出さず、押すと招待のダイアログを開く", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", { inviteCode: "0123456789AB" });
      expect(screen.queryByText("0123-4567-89AB")).toBeNull();

      // When
      await user.click(inviteButton() as HTMLElement);
      await settle();

      // Then
      expect(
        screen.getByRole("dialog", { name: t("invite") }),
      ).toHaveTextContent("0123-4567-89AB");
    });

    it("押すと手元のコードを待たずに出してチームを読み直し、ほかの管理者が替えたコードが届くと差し替える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", { inviteCode: "0123456789AB" });
      rig.setInviteCode(TEAM_ID, "ZYXW98765432");
      const latest = await rig.reads.team(TEAM_ID);
      const reply = Promise.withResolvers<DbResponse>();
      rig.reads.team.mockReturnValueOnce(reply.promise);

      // When
      await user.click(inviteButton() as HTMLElement);
      await settle();
      const dialog = screen.getByRole("dialog", { name: t("invite") });
      const during = dialog.textContent;
      const spinnerDuring = screen.queryByTestId("waiting-spinner");
      await act(async () => reply.resolve(latest));

      // Then
      expect(during).toContain("0123-4567-89AB");
      expect(spinnerDuring).toBeNull();
      expect(dialog).toHaveTextContent("ZYXW-9876-5432");
      expect(dialog).not.toHaveTextContent("0123-4567-89AB");
    });

    it("押したときの読み直しが失敗すると、手元のコードのままで、失敗を示さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", { inviteCode: "0123456789AB" });
      rig.setInviteCode(TEAM_ID, "ZYXW98765432");
      rig.reads.team.mockResolvedValueOnce(FAILED);
      const readsBefore = rig.reads.team.mock.calls.length;

      // When
      await user.click(inviteButton() as HTMLElement);
      await settle();

      // Then
      expect(rig.reads.team.mock.calls.length).toBe(readsBefore + 1);
      expect(
        screen.getByRole("dialog", { name: t("invite") }),
      ).toHaveTextContent("0123-4567-89AB");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("メンバーには、招待の操作もコードも出さない", async () => {
      // Given
      const team = { inviteCode: "0123456789AB" };

      // When
      await show("member", team);

      // Then
      expect(region(t("members"))).toContainElement(row("佐藤"));
      expect(inviteButton()).toBeNull();
      expect(screen.queryByText("0123-4567-89AB")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("権限の切り替え", () => {
    it("ほかのメンバーを管理者にすると、確認を出さずに1回送り、行の権限が管理者になり、画面に留まる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      expect(rig.writes.set_team_member_role).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-2",
        p_role: "admin",
      });
      expect(row("鈴木")).toHaveTextContent(t("memberRole.admin"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rig.navigation.go).not.toHaveBeenCalled();
      expect(rig.navigation.replace).not.toHaveBeenCalled();
    });

    it("今の権限と同じ項目を選んでも、送らず、表示を変えない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await chooseRole(user, "鈴木", "member", "member");

      // Then
      expect(rig.writes.set_team_member_role).not.toHaveBeenCalled();
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
    });
  });

  describe("自分をメンバーにする操作", () => {
    it("自分の行で「メンバー」を選ぶと、確認のダイアログが開き、この時点では送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);

      // When
      await chooseSelfMember(user);

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(
        t("demoteSelfConfirm"),
      );
      expect(confirmButton()).toHaveTextContent(t("demoteSelfConfirmSubmit"));
      expect(rig.writes.set_team_member_role).not.toHaveBeenCalled();
    });

    it("確定して成功すると、送り、閉じて、画面に留まって読み直し、管理者の操作が消えて権限が文字だけになる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);

      // When
      await demoteSelf(user);

      // Then
      expect(rig.writes.set_team_member_role).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-1",
        p_role: "member",
      });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      expect(rig.navigation.replace).not.toHaveBeenCalled();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.member"));
      expect(inviteButton()).toBeNull();
      expect(queryButton(t("deleteTeam"))).toBeNull();
      expect(queryRoleButton("佐藤")).toBeNull();
      expect(queryMenuButton("鈴木")).toBeNull();
      expect(nameEditor()).toBeNull();
    });

    it("画面の一覧が古く、確定した後にサーバーが管理者が自分1人として断ると、専用の文言を確認ダイアログの中に出し、閉じず、読み直し、やめると文言が消えて管理者のままである", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ writes }) => {
        writes.set_team_member_role.mockResolvedValue(SOLE_ADMIN_REFUSAL);
      });

      // When
      await demoteSelf(user);

      // Then
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent(t("soleAdminFailure.changeMemberRole"));
      expect(dialog).not.toHaveTextContent("チームを削除してください");
      expect(confirmButton()).toBeInTheDocument();
      expect(cancelButton()).toBeInTheDocument();
      expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
    });

    it.each<[string, Arrange, string]>([
      [
        "失敗",
        ({ writes }) => {
          writes.set_team_member_role.mockResolvedValue(FAILED);
        },
        t("operationFailure.changeMemberRole"),
      ],
      [
        "送っている間に通信できなくなって届かない",
        ({ writes, connectivity }) => {
          writes.set_team_member_role.mockImplementation(
            offlineReply(connectivity),
          );
        },
        sharedText("offline"),
      ],
    ])(
      "確定して%sになると、文言をダイアログの中に出し、閉じない",
      async (_name, arrange, text) => {
        // Given
        const user = userEvent.setup();
        await show("admin", bothAdmins, arrange);

        // When
        await demoteSelf(user);

        // Then
        expect(screen.getByRole("dialog")).toHaveTextContent(text);
        expect(confirmButton()).toBeInTheDocument();
        expect(screen.getAllByRole("alert")).toHaveLength(1);
      },
    );
  });

  describe("メンバーの操作の失敗", () => {
    it("ほかのメンバーの権限の切り替えが失敗すると、失敗のダイアログに出し、行の下と先頭には出さず、読み直して元の権限のままにする。閉じると文言が消える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ writes }) => {
        writes.set_team_member_role.mockResolvedValue(FAILED);
      });
      const suzuki = row("鈴木");
      // 読み直しに頼らずに戻ることを確かめるため、読み直しは届かない。
      rig.reads.team.mockReturnValueOnce(pending());

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      expectNoticeDialog(t("operationFailure.changeMemberRole"));
      expect(suzuki).not.toHaveTextContent(
        t("operationFailure.changeMemberRole"),
      );
      expect(suzuki).toHaveTextContent(t("memberRole.member"));
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      await user.click(closeButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
    });

    it("「チームから除外」を選ぶと、確認を出さずに送り、読み直して行が消える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await removeMember(user, "鈴木");

      // Then
      expect(rig.writes.remove_team_member).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-2",
      });
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.queryByText("鈴木")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("失敗の後の読み直しでチームが見つからなくなると、見つからないの表示だけを出し、失敗の文言を残さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      // 失敗したが、別の端末でチームが既に削除されていた場面。
      rig.writes.set_team_member_role.mockImplementation(async () => {
        rig.removeTeam(TEAM_ID);
        return FAILED;
      });

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      expect(screen.getByText(t("notFound"))).toBeInTheDocument();
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("脱退の確認", () => {
    it("「脱退」を押すと、確認のダイアログが開き、拒否の文言は載せず、この時点では送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(t("leaveConfirm"));
      expect(screen.getByRole("dialog")).not.toHaveTextContent(
        t("soleAdminFailure.leaveTeam"),
      );
      expect(confirmButton()).toHaveTextContent(t("leaveConfirmSubmit"));
      expect(rig.writes.remove_team_member).not.toHaveBeenCalled();
    });

    // 偽の画面の移動は画面を替えないため、成功の直後の、移る前の表示が残る。
    it("確定して成功すると、自分を1回外し、チームを読み直さず、「チームが見つかりません。」を出さずにチームの表示のまま、一覧へ置き換えで移る(文言)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      const readsBefore = rig.reads.team.mock.calls.length;

      // When
      await leave(user);

      // Then
      expect(rig.writes.remove_team_member).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-1",
      });
      expect(rig.navigation.replace).toHaveBeenCalledExactlyOnceWith("/teams");
      expect(rig.navigation.go).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(readsBefore);
      expect(screen.queryByText("チームが見つかりません。")).toBeNull();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
      expect(
        screen.getByRole("button", { name: t("leaveTeam"), hidden: true }),
      ).toBeDisabled();
    });

    it("画面の一覧が古く、確定した後にサーバーが管理者が自分1人として断ると、専用の文言を確認ダイアログの中に出し、閉じず、読み直し、やめると文言が消える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ writes }) => {
        writes.remove_team_member.mockResolvedValue(SOLE_ADMIN_REFUSAL);
      });

      // When
      await leave(user);

      // Then
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent(t("soleAdminFailure.leaveTeam"));
      expect(dialog).not.toHaveTextContent("チームを削除してください");
      expect(confirmButton()).toBeInTheDocument();
      expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
      expect(rig.navigation.replace).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(t("soleAdminFailure.leaveTeam"))).toBeNull();
    });

    it.each([
      [
        "そのチームの画面に居れば、別の操作があっても移る",
        teamPath(TEAM_ID),
        1,
      ],
      ["別の画面へ移っていれば、移さない", "/rounds", 0],
    ])("成功した時点で%s", async (_name, here, moves) => {
      // Given
      const user = userEvent.setup();
      const reply = Promise.withResolvers<DbResponse>();
      const rig = await show("member", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(reply.promise);
      });
      await leave(user);
      rig.navigation.begin();
      window.history.replaceState(null, "", here);

      // When
      await act(async () => reply.resolve(ok()));

      // Then
      expect(rig.navigation.replace).toHaveBeenCalledTimes(moves);
      expect(rig.navigation.go).not.toHaveBeenCalled();
    });

    it("処理中は、ダイアログをEscで閉じられず、確定を重ねて押しても送るのは1回である", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(pending());
      });
      await user.click(button(t("leaveTeam")));
      await user.click(confirmButton());

      // When
      await user.keyboard("{Escape}");
      await user.click(confirmButton());

      // Then
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(cancelButton()).toBeDisabled();
      expect(rig.writes.remove_team_member).toHaveBeenCalledTimes(1);
    });
  });

  describe("チームの削除の確認", () => {
    // 偽の画面の移動は画面を替えないため、成功の直後の、移る前の表示が残る。
    it("確定すると、チームを削除し、チームを読み直さず、「チームが見つかりません。」を出さずにチームの表示のまま、一覧へ置き換えで移る(文言)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const readsBefore = rig.reads.team.mock.calls.length;

      // When
      await deleteTeam(user);

      // Then
      expect(rig.writes.delete_team).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
      });
      expect(rig.navigation.replace).toHaveBeenCalledExactlyOnceWith("/teams");
      expect(rig.reads.team).toHaveBeenCalledTimes(readsBefore);
      expect(screen.queryByText("チームが見つかりません。")).toBeNull();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
      expect(
        screen.getByRole("button", { name: t("deleteTeam"), hidden: true }),
      ).toBeDisabled();
    });
  });

  describe("行の操作の応答待ち中", () => {
    it("権限を選んだ時点で行の権限が変わり、ダイアログや処理中の印を出さず、名前、招待、全行の権限と除外、脱退、削除を操作できる", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      expect(roleButton("鈴木", "admin")).toBeEnabled();
      expect(roleButton("佐藤", "admin")).toBeEnabled();
      expect(menuButton("鈴木")).toBeEnabled();
      expect(nameEditor()).toBeEnabled();
      expect(inviteButton()).toBeEnabled();
      expect(button(t("leaveTeam"))).toBeEnabled();
      expect(button(t("deleteTeam"))).toBeEnabled();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByTestId("waiting-spinner")).toBeNull();
    });

    it("応答待ち中に元の権限へ戻すと、2回目も送り、元の権限を示す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });
      await chooseRole(user, "鈴木", "member", "admin");

      // When
      await chooseRole(user, "鈴木", "admin", "member");

      // Then
      expect(rig.writes.set_team_member_role).toHaveBeenCalledTimes(2);
      expect(rig.writes.set_team_member_role).toHaveBeenLastCalledWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-2",
        p_role: "member",
      });
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
    });

    it("除外した時点で、行が消えて人数が減る", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(pending());
      });

      // When
      await removeMember(user, "鈴木");

      // Then
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.queryByText("鈴木")).toBeNull();
      expect(region(t("members"))).toHaveTextContent(
        t("memberCount", { count: "1" }),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("除外が失敗すると、読み直しを待たずに行と人数が戻り、失敗のダイアログが出る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const removal = holdOnce(rig.writes.remove_team_member);
      await removeMember(user, "鈴木");
      rig.reads.team.mockReturnValueOnce(pending());

      // When
      await removal.reply(FAILED);

      // Then
      expectNoticeDialog(t("operationFailure.removeMember"));
      await user.click(closeButton());
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
      expect(region(t("members"))).toHaveTextContent(
        t("memberCount", { count: "2" }),
      );
    });

    it("2件の失敗は1つの失敗のダイアログに2件とも出て、閉じると消え、後の失敗でまた開く", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", threeMembers);
      const first = holdOnce(rig.writes.set_team_member_role);
      await chooseRole(user, "鈴木", "member", "admin");
      const second = holdOnce(rig.writes.set_team_member_role);
      await chooseRole(user, "田中", "member", "admin");
      const text = t("operationFailure.changeMemberRole");

      // When
      await first.reply(FAILED);
      await second.reply(FAILED);

      // Then
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(screen.getAllByText(text)).toHaveLength(2);
      await user.click(closeButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(text)).toBeNull();
      rig.writes.remove_team_member.mockResolvedValueOnce(FAILED);
      await removeMember(user, "鈴木");
      expectNoticeDialog(t("operationFailure.removeMember"));
      expect(screen.queryByText(text)).toBeNull();
    });

    it("権限の変更が成功した後、読み直しが届くまで新しい権限を示し、届いた後は届いた権限を示す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      // 別の端末が元の権限に戻した状況を、変更前の内容の応答で表す。
      const restored = await rig.reads.team(TEAM_ID);
      const reload = Promise.withResolvers<DbResponse>();
      rig.reads.team.mockReturnValueOnce(reload.promise);
      await chooseRole(user, "鈴木", "member", "admin");

      // When
      const during = row("鈴木").textContent;
      await act(async () => reload.resolve(restored));
      await settle();

      // Then
      expect(during).toContain(t("memberRole.admin"));
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
    });

    it("名前の入力中に先の操作が失敗しても、失敗のダイアログを閉じると名前のダイアログと入力が残る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const change = holdOnce(rig.writes.set_team_member_role);
      await chooseRole(user, "鈴木", "member", "admin");
      await user.click(nameEditor() as HTMLElement);
      await user.clear(nameInput());
      await user.type(nameInput(), "夜練");

      // When
      await change.reply(FAILED);
      const shown = screen.queryByText(t("operationFailure.changeMemberRole"));
      await user.click(closeButton());

      // Then
      expect(shown).not.toBeNull();
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
      expect(nameInput()).toHaveValue("夜練");
    });
  });

  describe("先の行の操作と確認の操作", () => {
    it.each([
      ["成功", ok(), 0],
      ["失敗", FAILED, 1],
    ])(
      "応答待ち中に開いた脱退の確認は、先の操作が%sしても開いたままで確定もやめるも押せ、中に先の失敗を出さない",
      async (_result, response, failures) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin");
        const change = holdOnce(rig.writes.set_team_member_role);
        await chooseRole(user, "鈴木", "member", "admin");
        await user.click(button(t("leaveTeam")));

        // When
        await change.reply(response);

        // Then
        const text = t("operationFailure.changeMemberRole");
        const confirmDialog = confirmButton().closest(
          "[role='dialog']",
        ) as HTMLElement;
        expect(screen.queryAllByText(text)).toHaveLength(failures);
        expect(confirmDialog).not.toHaveTextContent(text);
        expect(
          within(confirmDialog).queryByRole("alert", { hidden: true }),
        ).toBeNull();
        if (failures > 0) await user.click(closeButton());
        expect(screen.queryByText(text)).toBeNull();
        expect(screen.getByRole("dialog")).toHaveTextContent(t("leaveConfirm"));
        expect(confirmButton()).toBeEnabled();
        expect(cancelButton()).toBeEnabled();
      },
    );

    it("確認の操作の実行中に先の操作が終わっても、確認のダイアログは処理中のままである", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(pending());
      });
      const change = holdOnce(rig.writes.set_team_member_role);
      await chooseRole(user, "鈴木", "member", "admin");
      await leave(user);

      // When
      await change.reply(ok());

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(t("leaveConfirm"));
      expect(confirmButton()).toBeDisabled();
      expect(cancelButton()).toBeDisabled();
    });

    it("管理者を自分1人にする変更の応答待ち中に「脱退」を押すと、送らずに拒否のダイアログが出る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });
      await chooseRole(user, "鈴木", "admin", "member");

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expectNoticeDialog(t("soleAdminFailure.leaveTeam"));
      expect(rig.writes.remove_team_member).not.toHaveBeenCalled();
    });

    it("自分の降格は、確定しても応答までダイアログを閉じず、表示と管理者の操作を変えない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", bothAdmins, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });

      // When
      await demoteSelf(user);

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(
        t("demoteSelfConfirm"),
      );
      expect(
        within(hiddenRow("佐藤")).getByRole("combobox", {
          name: t("memberRoleLabel"),
          hidden: true,
        }),
      ).toHaveTextContent(t("memberRole.admin"));
      expect(
        screen.getByRole("button", { name: t("invite"), hidden: true }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: t("deleteTeam"), hidden: true }),
      ).toBeInTheDocument();
    });
  });

  describe("管理者が自分1人のときの、直接の拒否のダイアログ", () => {
    const leaveText = t("soleAdminFailure.leaveTeam");
    const roleText = t("soleAdminFailure.changeMemberRole");

    it("「脱退」を押すと、確認の操作を待たずに拒否のダイアログが開き、文言と「閉じる」だけを持ち、送らず、処理中にならず、読み直さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", soleAdmin);

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expectNoticeDialog(leaveText);
      expect(screen.getByRole("dialog")).not.toHaveTextContent(
        "チームを削除してください",
      );
      expect(screen.getByRole("dialog")).not.toHaveTextContent(
        t("leaveConfirm"),
      );
      expect(
        within(screen.getByRole("dialog")).queryByRole("button", {
          name: t("leaveConfirmSubmit"),
        }),
      ).toBeNull();
      expect(rig.writes.remove_team_member).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(1);
    });

    it("拒否のダイアログは、Escでも閉じる", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", soleAdmin);
      await user.click(button(t("leaveTeam")));

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(leaveText)).toBeNull();
    });

    it("自分の行で「メンバー」を選ぶと、同じく拒否のダイアログが開き、確認の問いと「メンバーにする」を持たず、送らず、読み直さない。閉じると文言が消えて管理者のままである", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", soleAdmin);

      // When
      await chooseSelfMember(user);

      // Then
      expectNoticeDialog(roleText);
      expect(screen.getByRole("dialog")).not.toHaveTextContent(
        t("demoteSelfConfirm"),
      );
      expect(
        within(screen.getByRole("dialog")).queryByRole("button", {
          name: t("demoteSelfConfirmSubmit"),
        }),
      ).toBeNull();
      expect(rig.writes.set_team_member_role).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(1);
      await user.click(closeButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(roleText)).toBeNull();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
    });
  });

  describe("メンバーの一覧", () => {
    it("管理者が見ると、権限は全ての行(自分を含む)で、今の権限を表示する押せる選択欄である", async () => {
      // Given

      // When
      await show("admin", bothAdmins);

      // Then
      expect(roleButton("佐藤", "admin")).toBeEnabled();
      expect(roleButton("鈴木", "admin")).toBeEnabled();
    });

    it("メンバーが見ると、権限は文字だけで、トリガーもメニューもない", async () => {
      // Given

      // When
      await show("member");

      // Then
      for (const name of ["佐藤", "鈴木"]) {
        expect(queryRoleButton(name)).toBeNull();
        expect(queryMenuButton(name)).toBeNull();
      }
      expect(row("佐藤")).toHaveTextContent(t("memberRole.member"));
      expect(row("鈴木")).toHaveTextContent(t("memberRole.admin"));
    });

    it("管理者が見ると、自分以外の行にだけ、「チームから除外」だけのメニューがある", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");

      // When
      await user.click(menuButton("鈴木"));

      // Then
      const items = await screen.findAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual([
        t("removeMember"),
      ]);
      expect(queryMenuButton("佐藤")).toBeNull();
    });

    it("見出し「メンバー」の行に、メンバー一覧の件数を出す", async () => {
      // Given

      // When
      await show("member");

      // Then
      const heading = screen.getByRole("heading", { name: t("members") });
      expect(heading.parentElement).toHaveTextContent(
        t("memberCount", { count: "2" }),
      );
    });
  });
});
