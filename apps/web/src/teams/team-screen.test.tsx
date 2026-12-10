import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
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
});

beforeEach(() => {
  nav.pathname = `/teams/${TEAM_ID}`;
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
    { teams: [teamWith(role, overrides)] },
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
// 招待コードの区画。
const inviteRow = () => region(t("inviteCode"));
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

async function press(user: User, name: string) {
  await user.click(button(name));
  await settle();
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

// チームの名前を押して変え、Enterで確定する。
async function renameTeam(user: User, name: string, from = "朝練") {
  await user.click(nameEditor(from) as HTMLElement);
  const input = screen.getByRole("textbox", { name: t("teamName") });
  await user.clear(input);
  if (name !== "") await user.type(input, name);
  await user.keyboard("{Enter}");
  await settle();
}

describe("TeamScreen", () => {
  describe("読み込み", () => {
    it("読み込みの間は、戻ると読み込み中の表示だけを出す", () => {
      // Given
      const arrange: Arrange = ({ reads }) => {
        reads.team.mockReturnValue(pending());
      };

      // When
      renderWithTeams(<TeamScreen />, {}, arrange);

      // Then
      expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
      expect(screen.getByRole("link", { name: t("back") })).toHaveAttribute(
        "href",
        "/teams",
      );
      expect(screen.getAllByRole("link")).toHaveLength(1);
      expect(screen.queryAllByRole("button")).toEqual([]);
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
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
    });

    it("所属していないなどで行が無いチームは、「チームが見つかりません。」と戻るを出す(文言)", async () => {
      // Given

      // When
      renderWithTeams(<TeamScreen />);
      await settle();

      // Then
      expect(screen.getByText("チームが見つかりません。")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "戻る" })).toBeInTheDocument();
      expect(screen.queryAllByRole("button")).toEqual([]);
    });

    it("取得の失敗は、失敗の文言と戻ると再試行を出し、内容を出さない(文言)", async () => {
      // Given
      const arrange: Arrange = ({ reads }) => {
        reads.team.mockResolvedValue(FAILED);
      };

      // When
      await show("admin", {}, arrange);

      // Then
      expect(screen.getByText("読み込みに失敗しました。")).toBeInTheDocument();
      expect(button(sharedText("fetchRetry"))).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "戻る" })).toBeInTheDocument();
      expect(screen.queryAllByRole("listitem")).toEqual([]);
    });

    it("取得の失敗の後に再試行すると、内容を表示する", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ reads }) => {
        reads.team.mockResolvedValueOnce(FAILED);
      });

      // When
      await press(user, sharedText("fetchRetry"));

      // Then
      expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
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

    it("名前を変えてEnterで確定すると、その名前で1回変更し、読み直して新しい名前を表示し、確認を出さない", async () => {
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

    it("確定した後、読み直しが終わるまで、古い名前へ戻らない", async () => {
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
      "%sにして確定すると、送らず、元の名前の表示に戻り、失敗の文言を出さない",
      async (_state, value) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin");

        // When
        await renameTeam(user, value);

        // Then
        expect(rig.writes.rename_team).not.toHaveBeenCalled();
        expect(nameEditor("朝練")).toBeInTheDocument();
        expect(screen.queryByRole("alert")).toBeNull();
      },
    );

    it("送っている間は、入力した新しい名前を表示し、押しても編集にならない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.rename_team.mockReturnValue(pending());
      });

      // When
      await renameTeam(user, "夜練");
      await user.click(nameEditor("夜練") as HTMLElement);

      // Then
      expect(nameEditor("夜練")).toBeDisabled();
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("更新が失敗すると、元の名前に戻し、本文の先頭の通知に出して、読み直す(行の下とダイアログには出ない)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ writes }) => {
        writes.rename_team.mockResolvedValue(FAILED);
      });

      // When
      await renameTeam(user, "夜練");

      // Then
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(t("operationFailure.rename"));
      expect(alert.closest("li")).toBeNull();
      expect(alert.closest('[role="dialog"]')).toBeNull();
      expect(nameEditor("朝練")).toBeInTheDocument();
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
    });
  });

  describe("本文の区画と招待コードの行", () => {
    it("メンバーの画面は、メンバーの行と「脱退」だけで、招待コードの行と「チームを削除」を出さない", async () => {
      // Given
      const team = { inviteCode: "0123456789AB" };

      // When
      await show("member", team);

      // Then
      expect(region(t("members"))).toContainElement(row("佐藤"));
      expect(region(t("teamManagement"))).toContainElement(
        button(t("leaveTeam")),
      );
      expect(screen.queryByText(t("inviteCode"))).toBeNull();
      expect(screen.queryByText("0123-4567-89AB")).toBeNull();
      expect(queryButton(t("deleteTeam"))).toBeNull();
    });

    it("コードがあれば、見出し行の中に「無効化」があり、本文はコピーのボタン1つで、「招待コードを発行」は出ない", async () => {
      // Given

      // When
      await show("admin", { inviteCode: "0123456789AB" });

      // Then
      const heading = within(inviteRow()).getByRole("heading", {
        level: 2,
        name: t("inviteCode"),
      });
      const disable = within(inviteRow()).getByRole("button", {
        name: t("inviteCodeDelete"),
      });
      expect(heading.parentElement).toContainElement(disable);
      expect(
        within(inviteRow()).getByRole("button", { name: "0123-4567-89AB" }),
      ).toBeInTheDocument();
      expect(queryButton(t("inviteCodeIssue"))).toBeNull();
    });

    it("コードが無ければ、「招待コードを発行」のボタンがあり、見出し行に「無効化」もコピーのボタンも出ない", async () => {
      // Given

      // When
      await show("admin");

      // Then
      expect(
        within(inviteRow()).getByRole("button", { name: t("inviteCodeIssue") }),
      ).toBeInTheDocument();
      expect(queryButton(t("inviteCodeDelete"))).toBeNull();
      expect(screen.queryByRole("button", { name: /をコピー/ })).toBeNull();
    });

    it("招待コードを発行すると、確認を出さずに1回送り、読み直したコードと「無効化」を表示する", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await press(user, t("inviteCodeIssue"));

      // Then
      expect(rig.writes.issue_team_invite_code).toHaveBeenCalledExactlyOnceWith(
        {
          p_team_id: TEAM_ID,
        },
      );
      expect(screen.getByText("NEWC-ODE1-2345")).toBeInTheDocument();
      expect(button(t("inviteCodeDelete"))).toBeEnabled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("「無効化」を押すと、確認を出さずに1回送り、「招待コードを発行」を表示する", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", { inviteCode: "0123456789AB" });

      // When
      await press(user, t("inviteCodeDelete"));

      // Then
      expect(
        rig.writes.delete_team_invite_code,
      ).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
      });
      expect(button(t("inviteCodeIssue"))).toBeEnabled();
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

    it("ほかの管理者をメンバーにすると、確認を出さずにメンバーとして送り、行の権限がメンバーになる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);

      // When
      await chooseRole(user, "鈴木", "admin", "member");

      // Then
      expect(rig.writes.set_team_member_role).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-2",
        p_role: "member",
      });
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
      expect(screen.queryByRole("dialog")).toBeNull();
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
      expect(screen.queryByText(t("inviteCode"))).toBeNull();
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
      expect(screen.queryByRole("alert")).toBeNull();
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
        t("offline"),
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
        expect(screen.queryByRole("alert")).toBeNull();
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
    it("確定して成功すると、自分を1回外し、読み込みを呼ばず、「チームが見つかりません。」を出さずにチームの表示のまま、一覧へ置き換えで移る(文言)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      const readsBefore = rig.readCount();

      // When
      await leave(user);

      // Then
      expect(rig.writes.remove_team_member).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_user_id: "user-1",
      });
      expect(rig.navigation.replace).toHaveBeenCalledExactlyOnceWith("/teams");
      expect(rig.navigation.go).not.toHaveBeenCalled();
      expect(rig.readCount()).toBe(readsBefore);
      expect(screen.queryByText("チームが見つかりません。")).toBeNull();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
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
      expect(screen.queryByRole("alert")).toBeNull();
      expect(rig.navigation.replace).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(t("soleAdminFailure.leaveTeam"))).toBeNull();
    });

    it("失敗になると、文言をダイアログの中に出し、閉じない", async () => {
      // Given
      const user = userEvent.setup();
      await show("member", {}, ({ writes }) => {
        writes.remove_team_member.mockResolvedValue(FAILED);
      });

      // When
      await leave(user);

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(
        t("operationFailure.leaveTeam"),
      );
      expect(screen.queryByRole("alert")).toBeNull();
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
    it("確定すると、チームを削除し、読み込みを呼ばず、「チームが見つかりません。」を出さずにチームの表示のまま、一覧へ置き換えで移る(文言)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const readsBefore = rig.readCount();

      // When
      await deleteTeam(user);

      // Then
      expect(rig.writes.delete_team).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
      });
      expect(rig.navigation.replace).toHaveBeenCalledExactlyOnceWith("/teams");
      expect(rig.readCount()).toBe(readsBefore);
      expect(screen.queryByText("チームが見つかりません。")).toBeNull();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
    });
  });

  describe("処理中", () => {
    it("画面の操作の処理中は、チームの名前、権限とメニューのトリガー、「脱退」、「チームを削除」を操作できない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.issue_team_invite_code.mockReturnValue(pending());
      });

      // When
      await user.click(button(t("inviteCodeIssue")));

      // Then
      expect(button(t("inviteCodeIssue"))).toBeDisabled();
      expect(roleButton("佐藤", "admin")).toBeDisabled();
      expect(roleButton("鈴木", "member")).toBeDisabled();
      expect(menuButton("鈴木")).toBeDisabled();
      expect(button(t("leaveTeam"))).toBeDisabled();
      expect(button(t("deleteTeam"))).toBeDisabled();
      expect(nameEditor()).toBeDisabled();
    });
  });

  describe("失敗の文言", () => {
    it("招待コードの発行が失敗すると、失敗のダイアログに出し、区画の中と先頭には出さず、読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ writes }) => {
        writes.issue_team_invite_code.mockResolvedValue(FAILED);
      });
      const invite = inviteRow();

      // When
      await press(user, t("inviteCodeIssue"));

      // Then
      expectNoticeDialog(t("operationFailure.issueInviteCode"));
      expect(invite).not.toHaveTextContent(
        t("operationFailure.issueInviteCode"),
      );
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
    });
  });

  describe("招待コードのコピー", () => {
    // コピーのボタンの名前は、見えるコードの文字である。
    const copyName = "0123-4567-89AB";
    const withCode = { inviteCode: "0123456789AB" };

    function stubClipboard(writeText: () => Promise<void>) {
      const write = vi.fn(writeText);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: write },
      });
      return write;
    }

    afterEach(() => {
      vi.useRealTimers();
      Reflect.deleteProperty(navigator, "clipboard");
    });

    it("コピーのボタンを押すと、区切りのあるコードで1回書き、発行も削除も呼ばない", async () => {
      // Given
      const user = userEvent.setup();
      const write = stubClipboard(async () => {});
      const rig = await show("admin", withCode);

      // When
      await user.click(button(copyName));

      // Then
      expect(write).toHaveBeenCalledExactlyOnceWith("0123-4567-89AB");
      expect(rig.writes.issue_team_invite_code).not.toHaveBeenCalled();
      expect(rig.writes.delete_team_invite_code).not.toHaveBeenCalled();
    });

    it("コードの文字を押しても、同じボタンの中なのでコピーする。「無効化」を押してもコピーしない", async () => {
      // Given
      const user = userEvent.setup();
      const write = stubClipboard(async () => {});
      await show("admin", withCode);

      // When
      await user.click(screen.getByText("0123-4567-89AB"));
      await press(user, t("inviteCodeDelete"));

      // Then
      expect(write).toHaveBeenCalledTimes(1);
    });

    // コピーできた印は、アイコンの緑である。
    const copiedMark = () =>
      button(copyName)
        .querySelector("svg")
        ?.classList.contains("text-green-600");

    it("書き込めたら、コピーできた印を出す", async () => {
      // Given
      const user = userEvent.setup();
      stubClipboard(async () => {});
      await show("admin", withCode);

      // When
      await user.click(button(copyName));
      await settle();

      // Then
      expect(copiedMark()).toBe(true);
    });

    it("コピーできた印は、1.5秒たつと消える", async () => {
      // Given
      stubClipboard(async () => {});
      await show("admin", withCode);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(button(copyName));
      await settle();
      const shown = copiedMark();

      // When
      act(() => vi.advanceTimersByTime(1500));

      // Then
      expect(shown).toBe(true);
      expect(copiedMark()).toBe(false);
    });

    it("書き込みが拒否されたときは、コピーできた印も失敗の文言も出さない", async () => {
      // Given
      const user = userEvent.setup();
      stubClipboard(() => Promise.reject(new Error("拒否")));
      await show("admin", withCode);

      // When
      await user.click(button(copyName));
      await settle();

      // Then
      expect(copiedMark()).toBe(false);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("ほかの操作の処理中も、コピーのボタンは押せてコピーする", async () => {
      // Given
      const user = userEvent.setup();
      const write = stubClipboard(async () => {});
      await show("admin", withCode, ({ writes }) => {
        writes.rename_team.mockReturnValue(pending());
      });
      await renameTeam(user, "夜練");

      // When
      await user.click(button(copyName));

      // Then
      expect(write).toHaveBeenCalledTimes(1);
      expect(button(t("inviteCodeDelete"))).toBeDisabled();
    });
  });

  describe("チーム管理の区画", () => {
    it("見出し「チーム管理」が区画の名前になり、管理者はその区画に「脱退」と「チームを削除」がある", async () => {
      // Given

      // When
      await show("admin");

      // Then
      const management = region(t("teamManagement"));
      expect(
        within(management).getByRole("heading", {
          level: 2,
          name: t("teamManagement"),
        }),
      ).toBeInTheDocument();
      expect(management).toContainElement(button(t("leaveTeam")));
      expect(management).toContainElement(button(t("deleteTeam")));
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

    it("メンバーが見ると、権限は文字だけで、トリガーもメニューも空き箱もない", async () => {
      // Given

      // When
      await show("member");

      // Then
      for (const name of ["佐藤", "鈴木"]) {
        expect(queryRoleButton(name)).toBeNull();
        expect(queryMenuButton(name)).toBeNull();
        expect(row(name).querySelector("[aria-hidden='true']")).toBeNull();
      }
      expect(row("佐藤")).toHaveTextContent(t("memberRole.member"));
      expect(row("鈴木")).toHaveTextContent(t("memberRole.admin"));
    });

    it("管理者が見る自分以外の行には、「チームから除外」だけのメニューがある", async () => {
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
    });

    it("自分の行には、メニューの代わりに、読み上げとフォーカスの対象にならない空き箱がある", async () => {
      // Given

      // When
      await show("admin");

      // Then
      expect(queryMenuButton("佐藤")).toBeNull();
      // 行の右端(権限の右)の要素。
      const end = (name: string) =>
        row(name).lastElementChild?.lastElementChild;
      expect(end("佐藤")).toHaveAttribute("aria-hidden", "true");
      expect(end("鈴木")).toBe(menuButton("鈴木"));
    });

    it.each<[string, Role]>([
      ["管理者", "admin"],
      ["メンバー", "member"],
    ])(
      "%sが見ても、見出し「メンバー」と同じ見出し行に、メンバー一覧の件数を出す",
      async (_name, role) => {
        // Given

        // When
        await show(role);

        // Then
        const heading = screen.getByRole("heading", { name: t("members") });
        const count = t("memberCount", { count: "2" });
        expect(heading.parentElement).toHaveTextContent(count);
        expect(heading.parentElement).not.toBe(heading.closest("section"));
      },
    );
  });

  describe("画面を離れた後の結果", () => {
    it("脱退の応答を待つ間に画面を離れると、成功しても移らず、読み直さない", async () => {
      // Given
      const user = userEvent.setup();
      const reply = Promise.withResolvers<DbResponse>();
      const rig = await show("member", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(reply.promise);
      });
      await user.click(button(t("leaveTeam")));
      await user.click(confirmButton());
      const readsBefore = rig.readCount();
      rig.unmount();

      // When
      reply.resolve(ok());
      await settle();

      // Then
      expect(rig.navigation.replace).not.toHaveBeenCalled();
      expect(rig.readCount()).toBe(readsBefore);
    });
  });
});
