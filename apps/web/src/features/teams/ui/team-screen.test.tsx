import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeTeam,
  refused,
} from "../application/team-gateway-test-helpers";
import { TeamScreen } from "./team-screen";
import {
  offlineReply,
  renderWithTeams,
  settle,
  TEAM_ID,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({
  pathname: "",
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

const t = translatorFor("teams");
const sharedText = translatorFor("shared");

type Rig = ReturnType<typeof renderWithTeams>;
type User = ReturnType<typeof userEvent.setup>;
type Role = "admin" | "member";
type Arrange = Parameters<typeof renderWithTeams>[2];

afterEach(() => {
  vi.restoreAllMocks();
});

// 画面の移動は、History APIの履歴を積む・置き換える呼び出しを、移り先の経路で観測する(URLは変えない)。
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) =>
    nav.push(url),
  );
  vi.spyOn(window.history, "replaceState").mockImplementation((_s, _t, url) =>
    nav.replace(url),
  );
  nav.pathname = `/teams/${TEAM_ID}`;
});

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

// 行の権限のトリガー。名前は見える今の権限の文字である。
const roleButton = (name: string, role: Role) =>
  within(row(name)).getByRole("button", { name: t(`memberRole.${role}`) });
const queryRoleButton = (name: string, role: Role) =>
  within(row(name)).queryByRole("button", {
    name: t(`memberRole.${role}`),
  });
const menuName = (name: string) => t("memberMenuLabel", { name });
// チーム名の編集のボタン。その名前を表示しているときだけ返す。
const nameEditor = (name = "朝練") => {
  const editor = screen.queryByRole("button", { name: t("teamNameEdit") });
  return editor?.textContent === name ? editor : null;
};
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
    await screen.findByRole("menuitem", { name: t(`memberRole.${to}`) }),
  );
  await settle();
}

async function removeMember(user: User, name: string) {
  await user.click(button(menuName(name)));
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
    await screen.findByRole("menuitem", { name: t("memberRole.member") }),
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
      const arrange: Arrange = ({ gateway }) => {
        gateway.team.mockReturnValue(new Promise(() => {}));
      };

      // When
      renderWithTeams(<TeamScreen />, {}, arrange);

      // Then
      expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
      expect(
        screen.getAllByTestId("member-skeleton-row").length,
      ).toBeGreaterThan(0);
      expect(screen.getByRole("link", { name: t("back") })).toHaveAttribute(
        "href",
        "/teams",
      );
      expect(screen.getAllByRole("link")).toHaveLength(1);
      expect(screen.queryAllByRole("button")).toEqual([]);
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    });

    it("ユーザー名を読まず、チームの取得だけを呼ぶ", async () => {
      // Given

      // When
      const rig = await show("member");

      // Then
      expect(rig.gateway.userName).not.toHaveBeenCalled();
      expect(rig.gateway.team).toHaveBeenCalledTimes(1);
    });

    it("URLのIDのチームを読み、チームの名前を見出しにして、メンバーを表示する", async () => {
      // Given

      // When
      const rig = await show("member");

      // Then
      expect(rig.gateway.team).toHaveBeenCalledExactlyOnceWith(TEAM_ID);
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

    it("経路にIDが無ければ、問い合わせずに見つからないと表示する", async () => {
      // Given
      nav.pathname = "/teams/";
      const options = { teams: [teamWith("admin")] };

      // When
      const rig = renderWithTeams(<TeamScreen />, options);
      await settle();

      // Then
      expect(screen.getByText(t("notFound"))).toBeInTheDocument();
      expect(rig.gateway.team).not.toHaveBeenCalled();
    });

    it("IDの形は確かめず、経路の値で問い合わせる", async () => {
      // Given
      nav.pathname = "/teams/abc";

      // When
      const rig = renderWithTeams(<TeamScreen />);
      await settle();

      // Then
      expect(rig.gateway.team).toHaveBeenCalledExactlyOnceWith("abc");
    });

    it.each<[string, Arrange, string]>([
      [
        "失敗",
        ({ gateway }) => {
          gateway.team.mockResolvedValue({ status: "failed" });
        },
        "読み込みに失敗しました。",
      ],
      [
        "オフライン",
        ({ gateway, connectivity }) => {
          gateway.team.mockImplementation(offlineReply(connectivity));
        },
        "ネットワークに接続されていません",
      ],
    ])(
      "取得の%sは、失敗の文言と戻ると再試行を出し、内容を出さない(文言)",
      async (_name, arrange, message) => {
        // Given

        // When
        await show("admin", {}, arrange);

        // Then
        expect(screen.getByText(message)).toBeInTheDocument();
        expect(button(sharedText("fetchRetry"))).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "戻る" })).toBeInTheDocument();
        expect(screen.queryAllByRole("listitem")).toEqual([]);
      },
    );

    it("取得の失敗の後に再試行すると、内容を表示する", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.team.mockResolvedValueOnce({ status: "failed" });
      });

      // When
      await press(user, sharedText("fetchRetry"));

      // Then
      expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
      expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
    });

    it("取得が届かずに通信できなくなった後、通信が戻ると、再試行を押さずに内容を表示する", async () => {
      // Given
      const rig = await show("admin", {}, ({ gateway, connectivity }) => {
        gateway.team.mockImplementationOnce(offlineReply(connectivity));
      });

      // When
      await act(async () => rig.connectivity.goOnline());
      await settle();

      // Then
      expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
      expect(screen.queryByText(sharedText("fetchOffline"))).toBeNull();
    });
  });

  describe("チームの名前の編集", () => {
    it("管理者には、チームの名前が編集のボタンで、押すと入力欄になり、変更のダイアログも「名前を変更」のボタンもない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");

      // When
      await user.click(nameEditor() as HTMLElement);

      // Then
      expect(screen.getByRole("textbox", { name: t("teamName") })).toHaveValue(
        "朝練",
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(queryButton("名前を変更")).toBeNull();
    });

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
      expect(rig.gateway.renameTeam).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "夜練",
      );
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
      expect(nameEditor("夜練")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("名前を変えて入力欄の外へフォーカスを移しても、同じに確定する", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      await user.click(nameEditor() as HTMLElement);
      const input = screen.getByRole("textbox", { name: t("teamName") });
      await user.clear(input);
      await user.type(input, "夜練");

      // When
      await user.tab();
      await settle();

      // Then
      expect(rig.gateway.renameTeam).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "夜練",
      );
    });

    it("確定した後、読み直しが終わるまで、古い名前へ戻らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const reload = Promise.withResolvers<never>();
      rig.gateway.team.mockImplementationOnce(() => reload.promise as never);

      // When
      await renameTeam(user, "夜練");

      // Then
      expect(nameEditor("夜練")).toBeInTheDocument();
      expect(nameEditor("朝練")).toBeNull();
    });

    it("空にして確定すると、送らず、元の名前の表示に戻り、失敗の文言を出さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await renameTeam(user, "");

      // Then
      expect(rig.gateway.renameTeam).not.toHaveBeenCalled();
      expect(nameEditor("朝練")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("送っている間は、入力した新しい名前を表示し、押しても編集にならない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.renameTeam.mockReturnValue(new Promise(() => {}));
      });

      // When
      await renameTeam(user, "夜練");
      await user.click(nameEditor("夜練") as HTMLElement);

      // Then
      expect(nameEditor("夜練")).toBeDisabled();
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("ほかの操作の処理中も、チームの名前は押しても編集にならない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.issueInviteCode.mockReturnValue(new Promise(() => {}));
      });
      await user.click(button(t("inviteCodeIssue")));

      // When
      await user.click(nameEditor() as HTMLElement);

      // Then
      expect(nameEditor()).toBeDisabled();
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("更新が失敗すると、元の名前に戻し、本文の先頭の通知に出して、読み直す(行の下とダイアログには出ない)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ gateway }) => {
        gateway.renameTeam.mockResolvedValue({ status: "failed" });
      });

      // When
      await renameTeam(user, "夜練");

      // Then
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(t("operationFailure.rename"));
      expect(alert.closest("li")).toBeNull();
      expect(alert.closest('[role="dialog"]')).toBeNull();
      expect(nameEditor("朝練")).toBeInTheDocument();
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
    });

    it("通信できないときは、送らずに「ネットワークに接続されていません」を先頭の通知に出し、元の名前の表示にする", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.connectivity.goOffline();

      // When
      await renameTeam(user, "夜練");

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(t("offline"));
      expect(rig.gateway.renameTeam).not.toHaveBeenCalled();
      expect(nameEditor("朝練")).toBeInTheDocument();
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
      expect(rig.gateway.issueInviteCode).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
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
      expect(rig.gateway.deleteInviteCode).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
      );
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
      expect(rig.gateway.setMemberRole).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "user-2",
        "admin",
      );
      expect(row("鈴木")).toHaveTextContent(t("memberRole.admin"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(nav.push).not.toHaveBeenCalled();
      expect(nav.replace).not.toHaveBeenCalled();
    });

    it("ほかの管理者をメンバーにすると、確認を出さずにメンバーとして送り、行の権限がメンバーになる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);

      // When
      await chooseRole(user, "鈴木", "admin", "member");

      // Then
      expect(rig.gateway.setMemberRole).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "user-2",
        "member",
      );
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
      expect(rig.gateway.setMemberRole).not.toHaveBeenCalled();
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
      expect(rig.gateway.setMemberRole).not.toHaveBeenCalled();
    });

    it.each([
      ["キャンセル", (user: User) => user.click(cancelButton())],
      ["Esc", (user: User) => user.keyboard("{Escape}")],
    ])(
      "確認を%sでやめると、送らず、閉じて、自分は管理者のままである",
      async (_name, cancel) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin", bothAdmins);
        await chooseSelfMember(user);

        // When
        await cancel(user);
        await settle();

        // Then
        expect(rig.gateway.setMemberRole).not.toHaveBeenCalled();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
        expect(screen.getByText(t("inviteCode"))).toBeInTheDocument();
      },
    );

    it("確定して成功すると、送り、閉じて、画面に留まって読み直し、管理者の操作が消えて権限が文字だけになる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);

      // When
      await demoteSelf(user);

      // Then
      expect(rig.gateway.setMemberRole).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "user-1",
        "member",
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
      expect(nav.replace).not.toHaveBeenCalled();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.member"));
      expect(screen.queryByText(t("inviteCode"))).toBeNull();
      expect(queryButton(t("deleteTeam"))).toBeNull();
      expect(queryRoleButton("佐藤", "member")).toBeNull();
      expect(queryButton(menuName("鈴木"))).toBeNull();
      expect(nameEditor()).toBeNull();
    });

    it("画面の一覧が古く、確定した後にサーバーが管理者が自分1人として断ると、専用の文言を確認ダイアログの中に出し、閉じず、読み直し、やめると文言が消えて管理者のままである", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ gateway }) => {
        gateway.setMemberRole.mockResolvedValue(refused("sole-admin"));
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
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
    });

    it.each<[string, Arrange, string]>([
      [
        "失敗",
        ({ gateway }) => {
          gateway.setMemberRole.mockResolvedValue({ status: "failed" });
        },
        t("operationFailure.changeMemberRole"),
      ],
      [
        "送っている間に通信できなくなって届かない",
        ({ gateway, connectivity }) => {
          gateway.setMemberRole.mockImplementation(offlineReply(connectivity));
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
      const rig = await show("admin", {}, ({ gateway }) => {
        gateway.setMemberRole.mockResolvedValue({ status: "failed" });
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
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
      await user.click(closeButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
    });

    it("通信できないときは、送らずに、失敗のダイアログに「ネットワークに接続されていません」を出す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.connectivity.goOffline();

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      expectNoticeDialog(t("offline"));
      expect(rig.gateway.setMemberRole).not.toHaveBeenCalled();
    });

    it("「チームから除外」を選ぶと、確認を出さずに送り、読み直して行が消える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await removeMember(user, "鈴木");

      // Then
      expect(rig.gateway.removeMember).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "user-2",
      );
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.queryByText("鈴木")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("除外が失敗すると、失敗のダイアログに出し、行の下と先頭には出さない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.removeMember.mockResolvedValue({ status: "failed" });
      });
      const suzuki = row("鈴木");

      // When
      await removeMember(user, "鈴木");

      // Then
      expectNoticeDialog(t("operationFailure.removeMember"));
      expect(suzuki).not.toHaveTextContent(t("operationFailure.removeMember"));
    });

    it("失敗の後の読み直しでチームが見つからなくなると、見つからないの表示だけを出し、失敗の文言を残さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      // 失敗したが、別の端末でチームが既に削除されていた場面。
      rig.gateway.setMemberRole.mockImplementation(async () => {
        rig.removeTeam(TEAM_ID);
        return { status: "failed" };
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
      expect(rig.gateway.removeMember).not.toHaveBeenCalled();
    });

    it.each([
      ["キャンセル", (user: User) => user.click(cancelButton())],
      ["Esc", (user: User) => user.keyboard("{Escape}")],
    ])(
      "%sでやめると、送らず、移らず、閉じて、チームの表示のままである",
      async (_name, cancel) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("member");
        await user.click(button(t("leaveTeam")));

        // When
        await cancel(user);
        await settle();

        // Then
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(rig.gateway.removeMember).not.toHaveBeenCalled();
        expect(nav.replace).not.toHaveBeenCalled();
        expect(row("佐藤")).toBeInTheDocument();
      },
    );

    // 偽の画面の移動は画面を替えないため、成功の直後の、移る前の表示が残る。
    it("確定して成功すると、自分を1回外し、読み込みを呼ばず、「チームが見つかりません。」を出さずにチームの表示のまま、一覧へ置き換えで移る(文言)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      const readsBefore = rig.reads();

      // When
      await leave(user);

      // Then
      expect(rig.gateway.removeMember).toHaveBeenCalledExactlyOnceWith(
        TEAM_ID,
        "user-1",
      );
      expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/teams");
      expect(nav.push).not.toHaveBeenCalled();
      expect(rig.reads()).toBe(readsBefore);
      expect(screen.queryByText("チームが見つかりません。")).toBeNull();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
    });

    it("画面の一覧が古く、確定した後にサーバーが管理者が自分1人として断ると、専用の文言を確認ダイアログの中に出し、閉じず、読み直し、やめると文言が消える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ gateway }) => {
        gateway.removeMember.mockResolvedValue(refused("sole-admin"));
      });

      // When
      await leave(user);

      // Then
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent(t("soleAdminFailure.leaveTeam"));
      expect(dialog).not.toHaveTextContent("チームを削除してください");
      expect(confirmButton()).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(nav.replace).not.toHaveBeenCalled();
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(t("soleAdminFailure.leaveTeam"))).toBeNull();
    });

    it.each<[string, Arrange, string]>([
      [
        "失敗",
        ({ gateway }) => {
          gateway.removeMember.mockResolvedValue({ status: "failed" });
        },
        t("operationFailure.leaveTeam"),
      ],
      [
        "送っている間に通信できなくなって届かない",
        ({ gateway, connectivity }) => {
          gateway.removeMember.mockImplementation(offlineReply(connectivity));
        },
        t("offline"),
      ],
    ])(
      "%sになると、文言をダイアログの中に出し、閉じない",
      async (_name, arrange, text) => {
        // Given
        const user = userEvent.setup();
        await show("member", {}, arrange);

        // When
        await leave(user);

        // Then
        expect(screen.getByRole("dialog")).toHaveTextContent(text);
        expect(screen.queryByRole("alert")).toBeNull();
      },
    );

    it("通信できないときは、送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      rig.connectivity.goOffline();

      // When
      await leave(user);

      // Then
      expect(rig.writes()).toBe(0);
    });

    it("処理中は、ダイアログをEscで閉じられず、確定を重ねて押しても送るのは1回である", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member", {}, ({ gateway }) => {
        gateway.removeMember.mockReturnValue(new Promise(() => {}));
      });
      await user.click(button(t("leaveTeam")));
      await user.click(confirmButton());

      // When
      await user.keyboard("{Escape}");
      await user.click(confirmButton());

      // Then
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(cancelButton()).toBeDisabled();
      expect(rig.gateway.removeMember).toHaveBeenCalledTimes(1);
    });
  });

  describe("チームの削除の確認", () => {
    // 偽の画面の移動は画面を替えないため、成功の直後の、移る前の表示が残る。
    it("確定すると、チームを削除し、読み込みを呼ばず、「チームが見つかりません。」を出さずにチームの表示のまま、一覧へ置き換えで移る(文言)", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const readsBefore = rig.reads();

      // When
      await deleteTeam(user);

      // Then
      expect(rig.gateway.deleteTeam).toHaveBeenCalledExactlyOnceWith(TEAM_ID);
      expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/teams");
      expect(rig.reads()).toBe(readsBefore);
      expect(screen.queryByText("チームが見つかりません。")).toBeNull();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
    });

    it("やめると、削除を呼ばず、画面に留まる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      await user.click(button(t("deleteTeam")));

      // When
      await user.click(cancelButton());

      // Then
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
      expect(rig.gateway.deleteTeam).not.toHaveBeenCalled();
      expect(nav.replace).not.toHaveBeenCalled();
    });

    it("失敗はダイアログの中に出し、閉じず、やめると閉じて文言を消す", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.deleteTeam.mockResolvedValue({ status: "failed" });
      });
      await deleteTeam(user);

      // When
      const dialog = screen.getByRole("dialog");
      const during = dialog.textContent;
      await user.click(cancelButton());

      // Then
      expect(during).toContain(t("operationFailure.deleteTeam"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(t("operationFailure.deleteTeam"))).toBeNull();
    });

    it("通信できないときは、ダイアログの中に「ネットワークに接続されていません」を出し、送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.connectivity.goOffline();

      // When
      await deleteTeam(user);

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(t("offline"));
      expect(rig.writes()).toBe(0);
    });

    it("処理中は、確認のダイアログを閉じず、重ねて送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ gateway }) => {
        gateway.deleteTeam.mockReturnValue(new Promise(() => {}));
      });
      await user.click(button(t("deleteTeam")));
      await user.click(confirmButton());

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(confirmButton()).toBeDisabled();
      expect(cancelButton()).toBeDisabled();
      expect(rig.gateway.deleteTeam).toHaveBeenCalledTimes(1);
    });
  });

  describe("処理中", () => {
    it("画面の操作の処理中は、チームの名前、権限とメニューのトリガー、「脱退」、「チームを削除」を操作できない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.issueInviteCode.mockReturnValue(new Promise(() => {}));
      });

      // When
      await user.click(button(t("inviteCodeIssue")));

      // Then
      expect(button(t("inviteCodeIssue"))).toBeDisabled();
      expect(roleButton("佐藤", "admin")).toBeDisabled();
      expect(roleButton("鈴木", "member")).toBeDisabled();
      expect(button(menuName("鈴木"))).toBeDisabled();
      expect(button(t("leaveTeam"))).toBeDisabled();
      expect(button(t("deleteTeam"))).toBeDisabled();
      expect(nameEditor()).toBeDisabled();
    });
  });

  describe("失敗の文言", () => {
    it("失敗のダイアログを閉じて次の操作を始めると、前の失敗の文言が消えて成功する", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ gateway }) => {
        gateway.issueInviteCode.mockResolvedValueOnce({ status: "failed" });
      });
      await press(user, t("inviteCodeIssue"));
      await user.click(closeButton());

      // When
      await press(user, t("inviteCodeIssue"));

      // Then
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByText(t("operationFailure.issueInviteCode")),
      ).toBeNull();
      expect(screen.getByText("NEWC-ODE1-2345")).toBeInTheDocument();
    });

    it("招待コードの発行が失敗すると、失敗のダイアログに出し、区画の中と先頭には出さず、読み直す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ gateway }) => {
        gateway.issueInviteCode.mockResolvedValue({ status: "failed" });
      });
      const invite = inviteRow();

      // When
      await press(user, t("inviteCodeIssue"));

      // Then
      expectNoticeDialog(t("operationFailure.issueInviteCode"));
      expect(invite).not.toHaveTextContent(
        t("operationFailure.issueInviteCode"),
      );
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
    });

    it("招待コードの無効化が失敗すると、失敗のダイアログに出す", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", { inviteCode: "0123456789AB" }, ({ gateway }) => {
        gateway.deleteInviteCode.mockResolvedValue({ status: "failed" });
      });
      const invite = inviteRow();

      // When
      await press(user, t("inviteCodeDelete"));

      // Then
      expectNoticeDialog(t("operationFailure.deleteInviteCode"));
      expect(invite).not.toHaveTextContent(
        t("operationFailure.deleteInviteCode"),
      );
    });

    it.each(["unauthenticated", "unknown"] as const)(
      "読み込めた後の操作で、通信できてサインインの状態が%sなら、操作の失敗の文言を失敗のダイアログに出し、送らない(文言)",
      async (status) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin");
        rig.session.reading = { status };

        // When
        await press(user, t("inviteCodeIssue"));

        // Then
        expectNoticeDialog("招待コードの発行に失敗しました。");
        expect(rig.writes()).toBe(0);
      },
    );

    it("通信できないとき、サインインも確認できなくても、招待コードの発行は送らず、失敗のダイアログに「ネットワークに接続されていません」を出す", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.connectivity.goOffline();
      rig.session.reading = { status: "unknown" };

      // When
      await press(user, t("inviteCodeIssue"));

      // Then
      expectNoticeDialog("ネットワークに接続されていません");
      expect(rig.writes()).toBe(0);
    });

    it("失敗のダイアログを閉じた後に確認のダイアログを開くと、前の失敗の文言を載せない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", bothAdmins, ({ gateway }) => {
        gateway.issueInviteCode.mockResolvedValue({ status: "failed" });
      });
      await press(user, t("inviteCodeIssue"));
      await user.click(closeButton());

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expect(screen.getByRole("dialog")).toHaveTextContent(t("leaveConfirm"));
      expect(
        screen.queryByText(t("operationFailure.issueInviteCode")),
      ).toBeNull();
    });
  });

  describe("操作の後の読み直し", () => {
    // 打ち切った(結果が分からない)操作が、サーバーでは成立していて、読み直しでチームが見つからない場面。
    async function timeOut(
      user: User,
      method: "removeMember" | "deleteTeam",
      role: Role,
      run: (user: User) => Promise<void>,
    ) {
      const rig: Rig = await show(role, {}, ({ gateway }) => {
        gateway[method].mockReturnValue(new Promise(() => {}));
      });
      await run(user);
      rig.removeTeam(TEAM_ID);
      return rig;
    }

    it.each([
      ["脱退", "removeMember", "member", leave, "脱退に失敗しました。"],
      [
        "チームの削除",
        "deleteTeam",
        "admin",
        deleteTeam,
        "チームの削除に失敗しました。",
      ],
    ] as const)(
      "打ち切った%sの後の読み直しで見つからなくなると、見つからないの表示だけを出し、その操作の失敗の文言を出さない(文言)",
      async (_name, method, role, run, message) => {
        // Given
        const user = userEvent.setup();
        const rig = await timeOut(user, method, role, run);

        // When
        await act(() => rig.clock.advanceAsync(10_000));
        await settle();

        // Then
        expect(
          screen.getByText("チームが見つかりません。"),
        ).toBeInTheDocument();
        expect(screen.queryByText(message)).toBeNull();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(nav.replace).not.toHaveBeenCalled();
      },
    );

    it("読み直しに失敗しても、表示と開いたダイアログを変えず、読み込みの失敗を出さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member", {}, ({ gateway }) => {
        gateway.removeMember.mockResolvedValue({ status: "failed" });
      });
      rig.gateway.team.mockResolvedValue({ status: "failed" });

      // When
      await leave(user);

      // Then
      expect(rig.gateway.team).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { level: 1, hidden: true }),
      ).toHaveTextContent("朝練");
      expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
      expect(screen.queryByText(t("notFound"))).toBeNull();
    });
  });

  describe("招待コードの区画", () => {
    it("コードが無いときは、「招待コードを発行」のボタンがあり、コピーのボタンがない", async () => {
      // Given

      // When
      await show("admin");

      // Then
      expect(within(inviteRow()).getAllByRole("button")).toEqual([
        button(t("inviteCodeIssue")),
      ]);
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
      expect(rig.gateway.issueInviteCode).not.toHaveBeenCalled();
      expect(rig.gateway.deleteInviteCode).not.toHaveBeenCalled();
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
      await show("admin", withCode, ({ gateway }) => {
        gateway.renameTeam.mockReturnValue(new Promise(() => {}));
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

    it("メンバーの画面では、「脱退」だけで「チームを削除」がない", async () => {
      // Given

      // When
      await show("member");

      // Then
      const management = region(t("teamManagement"));
      expect(
        within(management)
          .getAllByRole("button")
          .map((b) => b.textContent),
      ).toEqual([t("leaveTeam")]);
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
      expect(rig.gateway.removeMember).not.toHaveBeenCalled();
      expect(rig.gateway.team).toHaveBeenCalledTimes(1);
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
      expect(rig.gateway.setMemberRole).not.toHaveBeenCalled();
      expect(rig.gateway.team).toHaveBeenCalledTimes(1);
      await user.click(closeButton());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(roleText)).toBeNull();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
    });

    it("「閉じる」で閉じると文言が消え、もう一度押すと、再び文言を載せて開く", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", soleAdmin);
      await user.click(button(t("leaveTeam")));

      // When
      await user.click(closeButton());
      const closed = screen.queryByText(leaveText);
      await user.click(button(t("leaveTeam")));

      // Then
      expect(closed).toBeNull();
      expect(screen.getByRole("dialog")).toHaveTextContent(leaveText);
    });

    it("管理者が2人のときは、押した時点では拒否の文言を載せない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", bothAdmins);

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expect(screen.getByRole("dialog")).not.toHaveTextContent(leaveText);
      expect(screen.getByRole("dialog")).toHaveTextContent(t("leaveConfirm"));
    });
  });

  describe("失敗の置き場所の移動", () => {
    it("管理者でなくなる読み直しの後は、チームの名前が編集のボタンから文字だけに替わる", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", bothAdmins);

      // When
      await demoteSelf(user);

      // Then
      expect(nameEditor()).toBeNull();
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "朝練",
      );
    });

    it("ダイアログを閉じると、ダイアログの中の失敗の文言が消える", async () => {
      // Given
      const user = userEvent.setup();
      await show("member", {}, ({ gateway }) => {
        gateway.removeMember.mockResolvedValue({ status: "failed" });
      });
      await leave(user);
      expect(screen.getByRole("dialog")).toHaveTextContent(
        t("operationFailure.leaveTeam"),
      );

      // When
      await user.click(cancelButton());

      // Then
      expect(screen.queryByText(t("operationFailure.leaveTeam"))).toBeNull();
    });
  });
});
