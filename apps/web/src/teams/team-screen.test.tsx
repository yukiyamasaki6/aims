import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FAKE_ORIGIN } from "@/invitation/browser-invitation-test-helpers";
import {
  SETTINGS_ACCOUNT_HASH,
  TEAM_SETTINGS_GENERAL_HASH,
  TEAM_SETTINGS_HASH,
  TEAM_SETTINGS_MEMBERS_HASH,
  TEAM_SETTINGS_NAME_HASH,
  teamPath,
} from "@/routes";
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

type Category = "members" | "general";

const CATEGORY_HASH: Record<Category, string> = {
  members: TEAM_SETTINGS_MEMBERS_HASH,
  general: TEAM_SETTINGS_GENERAL_HASH,
};

// 読み込んだときからハッシュが付いた履歴の項目にする。歯車を押さないので、読み直しは起きない。
function atHash(hash: string, state: unknown = null) {
  window.history.replaceState(state, "", `${teamPath(TEAM_ID)}${hash}`);
}
const at = (category: Category) => atHash(CATEGORY_HASH[category]);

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
// チーム設定。上に入れ子のダイアログがあると隠れた扱いになり、役割と名前では探せないため、見出しの文字から探す。
const querySettings = () =>
  screen
    .queryByText(t("teamSettings"))
    ?.closest<HTMLElement>("[role='dialog']") ?? null;
function settings() {
  const found = querySettings();
  if (!found) throw new Error("team settings not found");
  return found;
}
const dialogs = () => screen.queryAllByRole("dialog", { hidden: true });
function expectOnlySettings() {
  expect(dialogs()).toEqual([settings()]);
}
const settingsButton = () =>
  screen.queryByRole("button", { name: t("teamSettings"), hidden: true });
const settingsClose = () =>
  within(settings()).getByRole("button", { name: t("close") });
const categoryLink = (category: Category) =>
  within(settings()).getByRole("link", {
    name: t(category === "members" ? "members" : "general"),
  });
// チームの画面のヘッダーの見出し(ダイアログの中の項目の画面の見出しは除く)。
const header = () => {
  const found = screen
    .getAllByRole("heading", { level: 1, hidden: true })
    .find((heading) => !heading.closest("[role='dialog']"));
  if (!found) throw new Error("screen heading not found");
  return found;
};
// 「全般」の、管理者が押せるチーム名の行。その名前を表示しているときだけ返す。
const nameRow = (name = "朝練") =>
  within(settings()).queryByRole("link", {
    name: new RegExp(`^${t("teamName")}.*${name}`),
  });
// チーム名の項目の画面の、戻る操作。
const itemBack = () =>
  within(settings()).getByRole("button", { name: t("back") });
const queryNameInput = () =>
  screen.queryByRole("textbox", { name: t("teamName"), hidden: true });
const confirmButton = () => screen.getByTestId("confirm-dialog-confirm");
const cancelButton = () => screen.getByTestId("confirm-dialog-cancel");
const confirmDialog = () =>
  confirmButton().closest("[role='dialog']") as HTMLElement;
// base-uiの背景。最後のものが、一番上のダイアログの背景である。
function backdrop() {
  const backdrops = document.querySelectorAll(
    '[role="presentation"][data-open]',
  );
  return backdrops[backdrops.length - 1];
}
// ヘッダーの招待のボタン。
const inviteButton = () =>
  screen.queryByRole("button", { name: t("invite"), hidden: true });
const nameInput = () => screen.getByRole("textbox", { name: t("teamName") });
const saveName = () => button(sharedText("nameSave"));
// 「閉じる」だけのダイアログ。
const noticeDialog = (text: string) =>
  screen.getAllByText(text)[0].closest("[role='dialog']") as HTMLElement;
const noticeClose = (text: string) =>
  within(noticeDialog(text)).getByRole("button", { name: t("close") });
// 失敗・拒否のダイアログ(文言と「閉じる」だけを持ち、確認の確定とやめるを持たない)。
function expectNoticeDialog(text: string) {
  const dialog = noticeDialog(text);
  expect(dialog).not.toBeNull();
  expect(dialog).not.toBe(querySettings());
  expect(noticeClose(text)).toBeInTheDocument();
  expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
  expect(screen.queryByTestId("confirm-dialog-cancel")).toBeNull();
  // 通知の置き場所は1か所だけ。
  expect(screen.getAllByText(text)).toHaveLength(1);
  expect(screen.queryByRole("alert")).toBeNull();
}

// 歯車でチーム設定を開き、分類を選ぶ。履歴が1つ積まれ、戻る操作で閉じられる。
async function openByGear(user: User, category: Category = "members") {
  await user.click(settingsButton() as HTMLElement);
  await settle();
  if (category !== "members") await user.click(categoryLink(category));
}

async function chooseCategory(user: User, category: Category) {
  await user.click(categoryLink(category));
}

// ブラウザの戻るでチーム設定を閉じる。
async function closeByBack() {
  act(() => window.history.back());
  await waitFor(() => expect(querySettings()).toBeNull());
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

// 移動の呼び出しと、その時点のハッシュと履歴の状態を記録する。
function recordReplace(replace: {
  mockImplementation: (move: (path: string) => Promise<boolean>) => unknown;
}) {
  const calls: { path: string; hash: string; state: unknown }[] = [];
  replace.mockImplementation(async (path) => {
    calls.push({
      path,
      hash: window.location.hash,
      state: window.history.state,
    });
    return true;
  });
  return calls;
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

// 「全般」のチーム名の行を押して、項目の画面を開く。
async function openName(user: User, name = "朝練") {
  await user.click(nameRow(name) as HTMLElement);
  await settle();
}

// 項目の画面の名前を入れ直す。
async function typeName(user: User, name: string) {
  await user.clear(nameInput());
  if (name !== "") await user.type(nameInput(), name);
}

// 項目の画面を開き、名前を変えて保存する。
async function renameTeam(user: User, name: string, from = "朝練") {
  await openName(user, from);
  await typeName(user, name);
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
      expect(settingsButton()).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("URLのIDのチームを読み、チームの名前を見出しにして、本文には内容を出さない", async () => {
      // Given

      // When
      const rig = await show("member");

      // Then
      expect(rig.reads.team).toHaveBeenCalledExactlyOnceWith(TEAM_ID);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "朝練",
      );
      expect(screen.queryAllByRole("listitem")).toEqual([]);
      expect(queryButton(t("leaveTeam"))).toBeNull();
      expect(querySettings()).toBeNull();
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

  describe("ヘッダー", () => {
    it.each<[Role, boolean]>([
      ["admin", true],
      ["member", false],
    ])(
      "権限が%sなら、見出しは名前の文字だけで、チーム設定を開く操作があり、招待の操作は管理者だけにある",
      async (role, invitable) => {
        // Given

        // When
        await show(role);

        // Then
        expect(header()).toHaveTextContent("朝練");
        expect(within(header()).queryByRole("button")).toBeNull();
        expect(settingsButton()).toBeInTheDocument();
        expect(inviteButton() !== null).toBe(invitable);
        expect(queryButton(t("deleteTeam"))).toBeNull();
      },
    );

    it.each<[string, Arrange]>([
      [
        "読み込み中",
        ({ reads }) => {
          reads.team.mockReturnValue(pending());
        },
      ],
      [
        "読み込みの失敗",
        ({ reads }) => {
          reads.team.mockResolvedValue(FAILED);
        },
      ],
      [
        "オフライン",
        ({ connectivity }) => {
          connectivity.goOffline();
        },
      ],
      [
        "チームが無い状態",
        ({ reads }) => {
          reads.team.mockResolvedValue(ok(null));
        },
      ],
    ])(
      "%sでは、チーム設定のハッシュがあっても、チーム設定もその操作も出さない",
      async (_state, arrange) => {
        // Given
        at("members");

        // When
        await show("admin", {}, arrange);

        // Then
        expect(querySettings()).toBeNull();
        expect(settingsButton()).toBeNull();
      },
    );

    it("確認の操作の応答待ち中も、チーム設定は開け、招待は押せない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", bothAdmins, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(pending());
      });
      await openByGear(user, "general");
      await leave(user);
      await closeByBack();

      // When
      await user.click(settingsButton() as HTMLElement);
      await settle();

      // Then
      expect(querySettings()).not.toBeNull();
      expect(inviteButton()).toBeDisabled();
    });
  });

  describe("チーム設定の開閉と分類", () => {
    it("歯車を押すと、分類「メンバー」で開き、履歴を1つ積む(文言)", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");
      const pushState = vi.spyOn(window.history, "pushState");

      // When
      await user.click(screen.getByRole("button", { name: "チーム設定" }));
      await settle();

      // Then
      const dialog = screen.getByRole("dialog", { name: "チーム設定" });
      expect(
        within(dialog).getByRole("button", { name: "閉じる" }),
      ).toBeInTheDocument();
      const links = within(dialog).getAllByRole("link");
      expect(links.map((link) => link.textContent)).toEqual([
        "全般",
        "メンバー",
      ]);
      expect(links[1]).toHaveAttribute("aria-current", "page");
      expect(links[0]).not.toHaveAttribute("aria-current");
      expect(pushState).toHaveBeenCalledTimes(1);
      expect(window.location.hash).toBe(TEAM_SETTINGS_MEMBERS_HASH);
      expect(window.location.pathname).toBe(teamPath(TEAM_ID));
    });

    it("「全般」を選ぶと、中身が替わり、履歴を積まない(文言)", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");
      await openByGear(user);
      const length = window.history.length;

      // When
      await user.click(screen.getByRole("link", { name: "全般" }));

      // Then
      expect(categoryLink("general")).toHaveAttribute("aria-current", "page");
      expect(categoryLink("members")).not.toHaveAttribute("aria-current");
      expect(within(settings()).getByText("チーム名")).toBeInTheDocument();
      expect(screen.queryAllByRole("combobox")).toEqual([]);
      expect(window.location.hash).toBe(TEAM_SETTINGS_GENERAL_HASH);
      expect(window.history.length).toBe(length);
    });

    it("「全般」を見て閉じ、開き直すと、「メンバー」で開く", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");
      await openByGear(user, "general");
      await closeByBack();

      // When
      await user.click(settingsButton() as HTMLElement);
      await settle();

      // Then
      expect(categoryLink("members")).toHaveAttribute("aria-current", "page");
    });

    it.each<[string, (user: User) => Promise<void>]>([
      ["閉じる操作", (user) => user.click(settingsClose())],
      [
        "ブラウザの戻る",
        async () => {
          act(() => window.history.back());
        },
      ],
    ])(
      "分類を替えた後に%sで閉じると、開く前の履歴の状態に戻り、画面を移さない",
      async (_name, close) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin");
        await openByGear(user, "general");

        // When
        await close(user);

        // Then
        await waitFor(() => expect(querySettings()).toBeNull());
        expect(window.location.hash).toBe("");
        expect(window.history.state).toBeNull();
        expect(rig.navigation.go).not.toHaveBeenCalled();
        expect(rig.navigation.replace).not.toHaveBeenCalled();
      },
    );

    it("ハッシュを付けて開くと、内容が届いた後にその分類で開き、閉じると戻らずにハッシュだけを外す", async () => {
      // Given
      const user = userEvent.setup();
      at("general");
      const length = window.history.length;
      const go = vi.spyOn(window.history, "go");
      const release = Promise.withResolvers<void>();
      const rig = await show("admin", {}, ({ reads }) => {
        const read = reads.team.getMockImplementation() as NonNullable<
          ReturnType<typeof reads.team.getMockImplementation>
        >;
        reads.team.mockImplementationOnce(async (teamId) => {
          await release.promise;
          return read(teamId);
        });
      });
      const before = querySettings();

      // When
      await act(async () => release.resolve());
      await settle();

      // Then
      expect(before).toBeNull();
      expect(categoryLink("general")).toHaveAttribute("aria-current", "page");
      expect(rig.reads.team).toHaveBeenCalledTimes(1);
      expect(window.history.length).toBe(length);
      await user.click(settingsClose());
      expect(querySettings()).toBeNull();
      expect(window.location.hash).toBe("");
      expect(go).not.toHaveBeenCalled();
    });

    it.each([TEAM_SETTINGS_HASH, `${TEAM_SETTINGS_HASH}/unknown`])(
      "%sで開くと、履歴を増やさず「メンバー」のハッシュへ置き換えて開く",
      async (hash) => {
        // Given
        atHash(hash);
        const length = window.history.length;

        // When
        await show("admin");

        // Then
        expect(categoryLink("members")).toHaveAttribute("aria-current", "page");
        expect(window.location.hash).toBe(TEAM_SETTINGS_MEMBERS_HASH);
        expect(window.history.length).toBe(length);
      },
    );

    it.each([`${TEAM_SETTINGS_HASH}foo`, SETTINGS_ACCOUNT_HASH])(
      "%sで開くと、チーム設定は開かず、ハッシュを変えない",
      async (hash) => {
        // Given
        atHash(hash);

        // When
        await show("admin");

        // Then
        expect(querySettings()).toBeNull();
        expect(window.location.hash).toBe(hash);
      },
    );

    it("読み込みに失敗した後の再試行が成功すると、ハッシュの分類で開く", async () => {
      // Given
      const user = userEvent.setup();
      at("general");
      await show("admin", {}, ({ reads }) => {
        reads.team.mockResolvedValueOnce(FAILED);
      });
      expect(querySettings()).toBeNull();
      expect(window.location.hash).toBe(TEAM_SETTINGS_GENERAL_HASH);

      // When
      await user.click(button(sharedText("fetchRetry")));
      await settle();

      // Then
      expect(categoryLink("general")).toHaveAttribute("aria-current", "page");
    });

    it("所属していないチームをハッシュ付きで開くと、見つからない表示だけを出し、ハッシュを外す", async () => {
      // Given
      at("members");

      // When
      renderWithTeams(<TeamScreen />, { path: teamPath(TEAM_ID) });
      await settle();

      // Then
      expect(screen.getByText(t("notFound"))).toBeInTheDocument();
      expect(dialogs()).toEqual([]);
      expect(window.location.hash).toBe("");
    });

    it("開いている間にチームが見つからなくなると、閉じて開く前の履歴に戻り、失敗の文言を残さない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.writes.set_team_member_role.mockImplementation(async () => {
        rig.removeTeam(TEAM_ID);
        return FAILED;
      });
      await openByGear(user);

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      await waitFor(() => expect(window.location.hash).toBe(""));
      expect(screen.getByText(t("notFound"))).toBeInTheDocument();
      expect(dialogs()).toEqual([]);
      expect(window.history.state).toBeNull();
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
    });

    it.each([
      ["届かない", () => pending()],
      ["失敗する", async () => FAILED],
    ])(
      "歯車を押すと、読み直しを1回始め、%s場合も手元の内容で開いて、失敗を示さない",
      async (_name, reply) => {
        // Given
        const user = userEvent.setup();
        const rig = await show("admin");
        rig.reads.team.mockImplementationOnce(reply);

        // When
        await openByGear(user);

        // Then
        expect(rig.reads.team).toHaveBeenCalledTimes(2);
        expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
        expect(screen.queryByRole("alert")).toBeNull();
      },
    );

    it("歯車を押して読み直した内容が届くと、差し替える", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.removeTeam(TEAM_ID);
      rig.addTeam(teamWith("admin", threeMembers));

      // When
      await openByGear(user);

      // Then
      expect(row("田中")).toBeInTheDocument();
    });

    it("歯車を押すと、待っている移動をやめる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      rig.navigation.begin.mockClear();

      // When
      await openByGear(user);

      // Then
      expect(rig.navigation.begin).toHaveBeenCalled();
    });

    it("全体の設定の段数だけを持つ項目でチーム設定を閉じると、履歴を戻らずにハッシュだけを外す", async () => {
      // Given
      const user = userEvent.setup();
      atHash(TEAM_SETTINGS_MEMBERS_HASH, { settingsDepth: 3 });
      await show("admin");
      const go = vi.spyOn(window.history, "go");

      // When
      await user.click(settingsClose());

      // Then
      expect(querySettings()).toBeNull();
      expect(window.location.hash).toBe("");
      expect(go).not.toHaveBeenCalled();
    });
  });

  describe("分類「全般」", () => {
    it("管理者には、名前の行、脱退、チームの削除がある", async () => {
      // Given
      at("general");

      // When
      await show("admin");

      // Then
      expect(nameRow()).toBeInTheDocument();
      expect(button(t("leaveTeam"))).toBeEnabled();
      expect(button(t("deleteTeam"))).toBeEnabled();
    });

    it("メンバーには、同じ2つの分類があり、「全般」は名前の文字と脱退だけである", async () => {
      // Given
      const user = userEvent.setup();
      at("members");
      await show("member", { inviteCode: "0123456789AB" });
      expect(categoryLink("general")).toBeInTheDocument();

      // When
      await chooseCategory(user, "general");

      // Then
      expect(categoryLink("members")).toBeInTheDocument();
      expect(settings()).toHaveTextContent(t("teamName"));
      expect(settings()).toHaveTextContent("朝練");
      expect(nameRow()).toBeNull();
      expect(settings()).not.toHaveTextContent("変更");
      expect(button(t("leaveTeam"))).toBeEnabled();
      expect(queryButton(t("deleteTeam"))).toBeNull();
      expect(screen.queryByText("0123-4567-89AB")).toBeNull();
    });
  });

  describe("チームの名前の変更", () => {
    // 項目の画面から戻る操作は、履歴の移動なので、着くのを待つ。
    const waitForGeneral = () =>
      waitFor(() => {
        expect(queryNameInput()).toBeNull();
        expect(window.location.hash).toBe(TEAM_SETTINGS_GENERAL_HASH);
      });

    // 歯車で開いて、チーム名の項目の画面まで進む。
    async function openNameByGear(user: User, name = "朝練") {
      await openByGear(user, "general");
      await openName(user, name);
    }

    it("「全般」は、チーム名の行、脱退、削除の順で、名前の行は名前と「変更」を持つ(文言)", async () => {
      // Given
      at("general");

      // When
      await show("admin");

      // Then
      const rowLink = nameRow() as HTMLElement;
      expect(rowLink).toHaveTextContent("チーム名");
      expect(rowLink).toHaveTextContent("朝練");
      expect(rowLink).toHaveTextContent("変更");
      const inOrder = [
        rowLink,
        button(t("leaveTeam")),
        button(t("deleteTeam")),
      ];
      for (const [index, element] of inOrder.slice(1).entries()) {
        expect(
          inOrder[index].compareDocumentPosition(element) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
    });

    it("行を押すと、履歴を1つ積んで項目の画面を開き、見出し、戻る操作、今の名前の入力欄、保存の操作を出す", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");
      await openByGear(user, "general");
      const pushState = vi.spyOn(window.history, "pushState");

      // When
      await openName(user);

      // Then
      expect(
        within(settings()).getByRole("heading", { name: t("teamName") }),
      ).toBeInTheDocument();
      expect(itemBack()).toBeEnabled();
      expect(nameInput()).toHaveValue("朝練");
      expect(saveName()).toBeEnabled();
      expectOnlySettings();
      expect(categoryLink("general")).toHaveAttribute("aria-current", "page");
      expect(window.location.hash).toBe(TEAM_SETTINGS_NAME_HASH);
      expect(pushState).toHaveBeenCalledTimes(1);
    });

    it.each<[string, (user: User) => Promise<void>]>([
      ["項目の戻る操作", (user) => user.click(itemBack())],
      [
        "ブラウザの戻る",
        async () => {
          act(() => window.history.back());
        },
      ],
    ])("%sで、「全般」へ戻る", async (_name, goBack) => {
      // Given
      const user = userEvent.setup();
      await show("admin");
      await openNameByGear(user);

      // When
      await goBack(user);

      // Then
      await waitForGeneral();
      expect(nameRow()).toBeInTheDocument();
      expect(window.history.state).toMatchObject({ teamSettingsDepth: 1 });
    });

    it("読み込み時に開いた項目の画面で戻ると、履歴を増やさず「全般」へ置き換える", async () => {
      // Given
      atHash(TEAM_SETTINGS_NAME_HASH);
      const user = userEvent.setup();
      await show("admin");
      expect(nameInput()).toHaveValue("朝練");
      const length = window.history.length;

      // When
      await user.click(itemBack());

      // Then
      await waitForGeneral();
      expect(window.history.length).toBe(length);
    });

    it("管理者でないメンバーが項目の画面のハッシュを開いても、ハッシュと履歴を変えず項目の画面を表示する", async () => {
      // Given
      atHash(TEAM_SETTINGS_NAME_HASH);
      const length = window.history.length;

      // When
      await show("member");

      // Then
      expect(nameInput()).toHaveValue("朝練");
      expect(saveName()).toBeEnabled();
      expect(categoryLink("general")).toHaveAttribute("aria-current", "page");
      expect(window.location.hash).toBe(TEAM_SETTINGS_NAME_HASH);
      expect(window.history.length).toBe(length);
    });

    it("降格された後の保存が拒否されると、読み直しで降格が分かった後も、項目の画面と入力と失敗が残る", async () => {
      // Given
      at("general");
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.writes.rename_team.mockResolvedValue(FAILED);
      await openName(user);
      await typeName(user, "夜練");
      rig.removeTeam(TEAM_ID);
      rig.addTeam(teamWith("member"));

      // When
      await user.click(saveName());
      await settle();

      // Then
      expect(inviteButton()).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(
        t("operationFailure.rename"),
      );
      expect(nameInput()).toHaveValue("夜練");
      expect(saveName()).toBeEnabled();
      expect(header()).toHaveTextContent("朝練");
      expect(window.location.hash).toBe(TEAM_SETTINGS_NAME_HASH);
      expectOnlySettings();
    });

    it.each<[string, (user: User) => Promise<void>]>([
      ["閉じる操作", async () => {}],
      [
        "分類「メンバー」へ切り替えてから閉じる操作",
        (user) => chooseCategory(user, "members"),
      ],
    ])(
      "項目の画面から%sで閉じると、開く前の履歴の状態に戻る",
      async (_name, before) => {
        // Given
        const user = userEvent.setup();
        await show("admin");
        await openNameByGear(user);
        await before(user);

        // When
        await user.click(settingsClose());

        // Then
        await waitFor(() => expect(querySettings()).toBeNull());
        expect(window.location.hash).toBe("");
        expect(window.history.state).toBeNull();
      },
    );

    it("名前を変えて保存すると、その名前で1回送り、「全般」へ戻って、行と見出しが新しい名前になる", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      await openNameByGear(user);
      await typeName(user, "夜練");
      const readsBefore = rig.reads.team.mock.calls.length;

      // When
      await user.click(saveName());
      await settle();

      // Then
      await waitForGeneral();
      expect(rig.writes.rename_team).toHaveBeenCalledExactlyOnceWith({
        p_team_id: TEAM_ID,
        p_name: "夜練",
      });
      expect(rig.reads.team).toHaveBeenCalledTimes(readsBefore + 1);
      expect(nameRow("夜練")).toBeInTheDocument();
      expect(header()).toHaveTextContent("夜練");
      expect(window.history.state).toMatchObject({ teamSettingsDepth: 1 });
      expectOnlySettings();
    });

    it("保存した後、読み直しが終わるまで、古い名前へ戻らない", async () => {
      // Given
      at("general");
      const user = userEvent.setup();
      const rig = await show("admin");
      rig.reads.team.mockReturnValueOnce(pending());

      // When
      await renameTeam(user, "夜練");

      // Then
      await waitForGeneral();
      expect(nameRow("夜練")).toBeInTheDocument();
      expect(nameRow("朝練")).toBeNull();
      expect(header()).toHaveTextContent("夜練");
    });

    it.each([
      ["空", ""],
      ["空白だけ", "   "],
    ])(
      "%sにして保存すると、送らず、項目の画面のまま名前を求める",
      async (_state, value) => {
        // Given
        at("general");
        const user = userEvent.setup();
        const rig = await show("admin");

        // When
        await renameTeam(user, value);

        // Then
        expect(rig.writes.rename_team).not.toHaveBeenCalled();
        expect(nameInput()).toHaveAccessibleDescription(t("teamNameRequired"));
      },
    );

    it("今と同じ名前の保存は、送らずに「全般」へ戻る", async () => {
      // Given
      at("general");
      const user = userEvent.setup();
      const rig = await show("admin");

      // When
      await renameTeam(user, "朝練");

      // Then
      await waitForGeneral();
      expect(rig.writes.rename_team).not.toHaveBeenCalled();
    });

    it.each([
      ["error", t("operationFailure.rename")],
      ["offline", sharedText("offline")],
    ] as const)(
      "保存が%sなら、入力を残して項目の画面に理由を示す",
      async (status, message) => {
        // Given
        at("general");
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
        expect(nameInput()).toHaveValue("夜練");
        expect(window.location.hash).toBe(TEAM_SETTINGS_NAME_HASH);
        expectOnlySettings();
      },
    );

    it("入力途中の名前は、戻って開き直すと残らない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin");
      await openNameByGear(user);
      await typeName(user, "夜練");
      await user.click(itemBack());
      await waitForGeneral();

      // When
      await openName(user);

      // Then
      expect(nameInput()).toHaveValue("朝練");
    });

    it("開いている入力欄は、後から別の名前が読めても変えない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin");
      const reply = holdOnce(rig.writes.set_team_member_role);
      await openByGear(user);
      await chooseRole(user, "鈴木", "member", "admin");
      await chooseCategory(user, "general");
      await openName(user);
      rig.removeTeam(TEAM_ID);
      rig.addTeam(teamWith("admin", { name: "夕練" }));

      // When
      await reply.reply(ok());

      // Then
      expect(header()).toHaveTextContent("夕練");
      expect(nameInput()).toHaveValue("朝練");
    });

    // 項目の画面から離れる操作。
    const leaves: [string, (user: User) => Promise<void>][] = [
      [
        "項目の戻る操作",
        async (user) => {
          await user.click(itemBack());
          await waitForGeneral();
        },
      ],
      [
        "ブラウザの戻る",
        async () => {
          act(() => window.history.back());
          await waitForGeneral();
        },
      ],
      ["分類の切り替え", (user) => chooseCategory(user, "members")],
      [
        "閉じる操作",
        async (user) => {
          await user.click(settingsClose());
          await waitFor(() => expect(querySettings()).toBeNull());
        },
      ],
      [
        "Escキー",
        async (user) => {
          await user.keyboard("{Escape}");
          await waitFor(() => expect(querySettings()).toBeNull());
        },
      ],
    ];

    // 保存して応答を待つ間に、項目の画面を離れる。
    async function saveAndLeave(
      user: User,
      leaveScreen: (user: User) => Promise<void>,
    ) {
      const rig = await show("admin");
      const held = holdOnce(rig.writes.rename_team);
      await openNameByGear(user);
      await typeName(user, "夜練");
      await user.click(saveName());
      await leaveScreen(user);
      return { rig, held };
    }

    // 離れた場所から、分類「全般」を表示し直す。
    async function reopenGeneral(user: User) {
      if (querySettings() === null) await openByGear(user, "general");
      else await chooseCategory(user, "general");
    }

    it.each(leaves)(
      "保存の応答待ち中に%sで離れた後に成功すると、画面を移さず、読み直しが届く前から新しい名前になる",
      async (_name, leaveScreen) => {
        // Given
        const user = userEvent.setup();
        const { rig, held } = await saveAndLeave(user, leaveScreen);
        const hash = window.location.hash;
        const back = vi.spyOn(window.history, "back");
        rig.reads.team.mockReturnValue(pending());

        // When
        await held.reply(ok());

        // Then
        expect(back).not.toHaveBeenCalled();
        expect(window.location.hash).toBe(hash);
        expect(header()).toHaveTextContent("夜練");
        await reopenGeneral(user);
        expect(nameRow("夜練")).toBeInTheDocument();
      },
    );

    it.each(leaves)(
      "保存の応答待ち中に%sで離れた後の失敗は表示せず、開き直すと前の失敗なしで保存し直せる",
      async (_name, leaveScreen) => {
        // Given
        const user = userEvent.setup();
        const { rig, held } = await saveAndLeave(user, leaveScreen);

        // When
        await held.reply(FAILED);

        // Then
        const text = t("operationFailure.rename");
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText(text)).toBeNull();
        expect(header()).toHaveTextContent("朝練");
        await reopenGeneral(user);
        await openName(user);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(nameInput()).toHaveValue("朝練");
        await typeName(user, "夜練");
        await user.click(saveName());
        await settle();
        expect(rig.writes.rename_team).toHaveBeenCalledTimes(2);
      },
    );

    it("保存の応答待ち中に開き直すと、保存は押せずEnterでも送らず、脱退と削除は押せる", async () => {
      // Given
      const user = userEvent.setup();
      const { rig } = await saveAndLeave(user, leaves[0][1]);
      await openName(user);

      // When
      await typeName(user, "別練");
      await user.type(nameInput(), "{Enter}");

      // Then
      expect(saveName()).toBeDisabled();
      expect(rig.writes.rename_team).toHaveBeenCalledTimes(1);
      await user.click(itemBack());
      await waitForGeneral();
      expect(button(t("leaveTeam"))).toBeEnabled();
      expect(button(t("deleteTeam"))).toBeEnabled();
      expect(inviteButton()).toBeEnabled();
    });

    it.each([
      ["成功", ok(), "夜練"],
      ["失敗", FAILED, "朝練"],
    ])(
      "開き直した項目の画面は、先の保存の%sが届いても、移らず入力を変えず、保存が押せる",
      async (_name, response, shown) => {
        // Given
        const user = userEvent.setup();
        const { held } = await saveAndLeave(user, leaves[0][1]);
        await openName(user);

        // When
        await held.reply(response);

        // Then
        expect(window.location.hash).toBe(TEAM_SETTINGS_NAME_HASH);
        expect(nameInput()).toHaveValue("朝練");
        expect(saveName()).toBeEnabled();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(header()).toHaveTextContent(shown);
      },
    );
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
      at("members");

      // When
      await show("member", team);

      // Then
      expect(settings()).toContainElement(row("佐藤"));
      expect(inviteButton()).toBeNull();
      expect(screen.queryByText("0123-4567-89AB")).toBeNull();
      expectOnlySettings();
    });
  });

  describe("権限の切り替え", () => {
    it("ほかのメンバーを管理者にすると、確認を出さずに1回送り、行の権限が管理者になり、画面に留まる", async () => {
      // Given
      at("members");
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
      expectOnlySettings();
      expect(rig.navigation.go).not.toHaveBeenCalled();
      expect(rig.navigation.replace).not.toHaveBeenCalled();
    });

    it("今の権限と同じ項目を選んでも、送らず、表示を変えない", async () => {
      // Given
      at("members");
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
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);

      // When
      await chooseSelfMember(user);

      // Then
      expect(confirmDialog()).toHaveTextContent(t("demoteSelfConfirm"));
      expect(confirmButton()).toHaveTextContent(t("demoteSelfConfirmSubmit"));
      expect(rig.writes.set_team_member_role).not.toHaveBeenCalled();
    });

    it("確定して成功すると、送り、閉じて、画面に留まって読み直し、管理者の操作が消えて権限が文字だけになる", async () => {
      // Given
      at("members");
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
      expectOnlySettings();
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      expect(rig.navigation.replace).not.toHaveBeenCalled();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.member"));
      expect(inviteButton()).toBeNull();
      expect(queryRoleButton("佐藤")).toBeNull();
      expect(queryMenuButton("鈴木")).toBeNull();
      await chooseCategory(user, "general");
      expect(queryButton(t("deleteTeam"))).toBeNull();
      expect(nameRow()).toBeNull();
    });

    it("画面の一覧が古く、確定した後にサーバーが管理者が自分1人として断ると、専用の文言を確認ダイアログの中に出し、閉じず、読み直し、やめると文言が消えて管理者のままである", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ writes }) => {
        writes.set_team_member_role.mockResolvedValue(SOLE_ADMIN_REFUSAL);
      });

      // When
      await demoteSelf(user);

      // Then
      const dialog = confirmDialog();
      expect(dialog).toHaveTextContent(t("soleAdminFailure.changeMemberRole"));
      expect(dialog).not.toHaveTextContent("チームを削除してください");
      expect(confirmButton()).toBeInTheDocument();
      expect(cancelButton()).toBeInTheDocument();
      expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expectOnlySettings();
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
        at("members");
        const user = userEvent.setup();
        await show("admin", bothAdmins, arrange);

        // When
        await demoteSelf(user);

        // Then
        expect(confirmDialog()).toHaveTextContent(text);
        expect(confirmButton()).toBeInTheDocument();
        expect(screen.getAllByRole("alert")).toHaveLength(1);
      },
    );
  });

  describe("メンバーの操作の失敗", () => {
    it("ほかのメンバーの権限の切り替えが失敗すると、失敗のダイアログに出し、行の下と先頭には出さず、読み直して元の権限のままにする。閉じると文言が消える", async () => {
      // Given
      at("members");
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
      await user.click(noticeClose(t("operationFailure.changeMemberRole")));
      expectOnlySettings();
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
    });

    it("「チームから除外」を選ぶと、確認を出さずに送り、読み直して行が消える", async () => {
      // Given
      at("members");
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
      expectOnlySettings();
    });

    it("失敗の後の読み直しでチームが見つからなくなると、見つからないの表示だけを出し、失敗の文言を残さない", async () => {
      // Given
      at("members");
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
      at("general");
      const user = userEvent.setup();
      const rig = await show("member");

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expect(confirmDialog()).toHaveTextContent(t("leaveConfirm"));
      expect(confirmDialog()).not.toHaveTextContent(
        t("soleAdminFailure.leaveTeam"),
      );
      expect(confirmButton()).toHaveTextContent(t("leaveConfirmSubmit"));
      expect(rig.writes.remove_team_member).not.toHaveBeenCalled();
    });

    it("画面の一覧が古く、確定した後にサーバーが管理者が自分1人として断ると、専用の文言を確認ダイアログの中に出し、閉じず、読み直し、やめると文言が消える", async () => {
      // Given
      at("general");
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ writes }) => {
        writes.remove_team_member.mockResolvedValue(SOLE_ADMIN_REFUSAL);
      });

      // When
      await leave(user);

      // Then
      const dialog = confirmDialog();
      expect(dialog).toHaveTextContent(t("soleAdminFailure.leaveTeam"));
      expect(dialog).not.toHaveTextContent("チームを削除してください");
      expect(confirmButton()).toBeInTheDocument();
      expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
      expect(rig.navigation.replace).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(2);
      await user.click(cancelButton());
      expectOnlySettings();
      expect(screen.queryByText(t("soleAdminFailure.leaveTeam"))).toBeNull();
    });

    it.each([
      ["そのチームの画面に居れば、別の操作があっても移る", null, false, 1],
      ["別の画面へ移っていれば、移さない", "/rounds", false, 0],
      [
        "チーム設定を閉じて別の画面へ移っていれば、移さない",
        "/rounds",
        true,
        0,
      ],
    ])("成功した時点で%s", async (_name, here, closed, moves) => {
      // Given
      const user = userEvent.setup();
      const reply = Promise.withResolvers<DbResponse>();
      const rig = await show("member", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(reply.promise);
      });
      await openByGear(user, "general");
      await leave(user);
      if (closed) await closeByBack();
      rig.navigation.begin();
      if (here !== null) window.history.replaceState(null, "", here);
      const go = vi.spyOn(window.history, "go");

      // When
      await act(async () => reply.resolve(ok()));
      await settle();

      // Then
      await waitFor(() =>
        expect(rig.navigation.replace).toHaveBeenCalledTimes(moves),
      );
      expect(rig.navigation.go).not.toHaveBeenCalled();
      if (here !== null) {
        expect(go).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe(here);
      }
    });

    it("処理中は、ダイアログをEscで閉じられず、確定を重ねて押しても送るのは1回である", async () => {
      // Given
      at("general");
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
      expect(confirmDialog()).toBeInTheDocument();
      expect(querySettings()).not.toBeNull();
      expect(cancelButton()).toBeDisabled();
      expect(rig.writes.remove_team_member).toHaveBeenCalledTimes(1);
    });
  });

  describe("行の操作の応答待ち中", () => {
    it("権限を選んだ時点で行の権限が変わり、ダイアログや処理中の印を出さず、名前、招待、全行の権限と除外、脱退、削除を操作できる", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });

      // When
      await chooseRole(user, "鈴木", "member", "admin");

      // Then
      expectOnlySettings();
      expect(screen.queryByTestId("waiting-spinner")).toBeNull();
      expect(roleButton("鈴木", "admin")).toBeEnabled();
      expect(roleButton("佐藤", "admin")).toBeEnabled();
      expect(menuButton("鈴木")).toBeEnabled();
      expect(inviteButton()).toBeEnabled();
      await chooseCategory(user, "general");
      expect(nameRow()).toBeInTheDocument();
      expect(button(t("leaveTeam"))).toBeEnabled();
      expect(button(t("deleteTeam"))).toBeEnabled();
    });

    it("応答待ち中に元の権限へ戻すと、2回目も送り、元の権限を示す", async () => {
      // Given
      at("members");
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
      at("members");
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(pending());
      });

      // When
      await removeMember(user, "鈴木");

      // Then
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.queryByText("鈴木")).toBeNull();
      expect(settings()).toHaveTextContent(t("memberCount", { count: "1" }));
      expectOnlySettings();
    });

    it("除外が失敗すると、読み直しを待たずに行と人数が戻り、失敗のダイアログが出る", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin");
      const removal = holdOnce(rig.writes.remove_team_member);
      await removeMember(user, "鈴木");
      rig.reads.team.mockReturnValueOnce(pending());

      // When
      await removal.reply(FAILED);

      // Then
      expectNoticeDialog(t("operationFailure.removeMember"));
      await user.click(noticeClose(t("operationFailure.removeMember")));
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
      expect(settings()).toHaveTextContent(t("memberCount", { count: "2" }));
    });

    it("2件の失敗は1つの失敗のダイアログに2件とも出て、閉じると消え、後の失敗でまた開く", async () => {
      // Given
      at("members");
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
      expect(dialogs()).toHaveLength(2);
      expect(screen.getAllByText(text)).toHaveLength(2);
      await user.click(noticeClose(text));
      expectOnlySettings();
      expect(screen.queryByText(text)).toBeNull();
      rig.writes.remove_team_member.mockResolvedValueOnce(FAILED);
      await removeMember(user, "鈴木");
      expectNoticeDialog(t("operationFailure.removeMember"));
      expect(screen.queryByText(text)).toBeNull();
    });

    it("権限の変更が成功した後、読み直しが届くまで新しい権限を示し、届いた後は届いた権限を示す", async () => {
      // Given
      at("members");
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

    it("名前の入力中に先の操作が失敗しても、失敗のダイアログを閉じると項目の画面と入力が残る", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin");
      const change = holdOnce(rig.writes.set_team_member_role);
      await chooseRole(user, "鈴木", "member", "admin");
      await chooseCategory(user, "general");
      await openName(user);
      await typeName(user, "夜練");

      // When
      await change.reply(FAILED);
      const shown = screen.queryByText(t("operationFailure.changeMemberRole"));
      await user.click(noticeClose(t("operationFailure.changeMemberRole")));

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
        at("members");
        const user = userEvent.setup();
        const rig = await show("admin");
        const change = holdOnce(rig.writes.set_team_member_role);
        await chooseRole(user, "鈴木", "member", "admin");
        await chooseCategory(user, "general");
        await user.click(button(t("leaveTeam")));

        // When
        await change.reply(response);

        // Then
        const text = t("operationFailure.changeMemberRole");
        const confirming = confirmDialog();
        expect(screen.queryAllByText(text)).toHaveLength(failures);
        expect(confirming).not.toHaveTextContent(text);
        expect(
          within(confirming).queryByRole("alert", { hidden: true }),
        ).toBeNull();
        if (failures > 0) await user.click(noticeClose(text));
        expect(screen.queryByText(text)).toBeNull();
        expect(confirmDialog()).toHaveTextContent(t("leaveConfirm"));
        expect(confirmButton()).toBeEnabled();
        expect(cancelButton()).toBeEnabled();
      },
    );

    it("確認の操作の実行中に先の操作が終わっても、確認のダイアログは処理中のままである", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin", {}, ({ writes }) => {
        writes.remove_team_member.mockReturnValue(pending());
      });
      const change = holdOnce(rig.writes.set_team_member_role);
      await chooseRole(user, "鈴木", "member", "admin");
      await chooseCategory(user, "general");
      await leave(user);

      // When
      await change.reply(ok());

      // Then
      expect(confirmDialog()).toHaveTextContent(t("leaveConfirm"));
      expect(confirmButton()).toBeDisabled();
      expect(cancelButton()).toBeDisabled();
    });

    it("管理者を自分1人にする変更の応答待ち中に「脱退」を押すと、送らずに拒否のダイアログが出る", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });
      await chooseRole(user, "鈴木", "admin", "member");
      await chooseCategory(user, "general");

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expectNoticeDialog(t("soleAdminFailure.leaveTeam"));
      expect(rig.writes.remove_team_member).not.toHaveBeenCalled();
    });

    it("自分の降格は、確定しても応答までダイアログを閉じず、表示と管理者の操作を変えない", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      await show("admin", bothAdmins, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
      });

      // When
      await demoteSelf(user);

      // Then
      expect(confirmDialog()).toHaveTextContent(t("demoteSelfConfirm"));
      expect(
        within(hiddenRow("佐藤")).getByRole("combobox", {
          name: t("memberRoleLabel"),
          hidden: true,
        }),
      ).toHaveTextContent(t("memberRole.admin"));
      expect(inviteButton()).toBeInTheDocument();
    });
  });

  describe("管理者が自分1人のときの、直接の拒否のダイアログ", () => {
    const leaveText = t("soleAdminFailure.leaveTeam");
    const roleText = t("soleAdminFailure.changeMemberRole");

    it("「脱退」を押すと、確認の操作を待たずに拒否のダイアログが開き、文言と「閉じる」だけを持ち、送らず、処理中にならず、読み直さない", async () => {
      // Given
      at("general");
      const user = userEvent.setup();
      const rig = await show("admin", soleAdmin);

      // When
      await user.click(button(t("leaveTeam")));

      // Then
      expectNoticeDialog(leaveText);
      expect(noticeDialog(leaveText)).not.toHaveTextContent(
        "チームを削除してください",
      );
      expect(noticeDialog(leaveText)).not.toHaveTextContent(t("leaveConfirm"));
      expect(
        within(noticeDialog(leaveText)).queryByRole("button", {
          name: t("leaveConfirmSubmit"),
        }),
      ).toBeNull();
      expect(rig.writes.remove_team_member).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(1);
    });

    it("自分の行で「メンバー」を選ぶと、同じく拒否のダイアログが開き、確認の問いと「メンバーにする」を持たず、送らず、読み直さない。閉じると文言が消えて管理者のままである", async () => {
      // Given
      at("members");
      const user = userEvent.setup();
      const rig = await show("admin", soleAdmin);

      // When
      await chooseSelfMember(user);

      // Then
      expectNoticeDialog(roleText);
      expect(noticeDialog(roleText)).not.toHaveTextContent(
        t("demoteSelfConfirm"),
      );
      expect(
        within(noticeDialog(roleText)).queryByRole("button", {
          name: t("demoteSelfConfirmSubmit"),
        }),
      ).toBeNull();
      expect(rig.writes.set_team_member_role).not.toHaveBeenCalled();
      expect(rig.reads.team).toHaveBeenCalledTimes(1);
      await user.click(noticeClose(roleText));
      expectOnlySettings();
      expect(screen.queryByText(roleText)).toBeNull();
      expect(row("佐藤")).toHaveTextContent(t("memberRole.admin"));
    });
  });

  describe("メンバーの一覧", () => {
    it("管理者が見ると、権限は全ての行(自分を含む)で、今の権限を表示する押せる選択欄である", async () => {
      // Given
      at("members");

      // When
      await show("admin", bothAdmins);

      // Then
      expect(roleButton("佐藤", "admin")).toBeEnabled();
      expect(roleButton("鈴木", "admin")).toBeEnabled();
    });

    it("メンバーが見ると、権限は文字だけで、トリガーもメニューもない", async () => {
      // Given
      at("members");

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
      at("members");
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

    it("「メンバー」に、メンバー一覧の件数を出す", async () => {
      // Given
      at("members");

      // When
      await show("member");

      // Then
      expect(settings()).toHaveTextContent(t("memberCount", { count: "2" }));
    });
  });

  describe("チーム設定の中のダイアログ", () => {
    type Opener = [string, (user: User) => Promise<void>, () => boolean];
    const openers: Opener[] = [
      [
        "脱退の確認",
        (user) => user.click(button(t("leaveTeam"))),
        () => screen.queryByTestId("confirm-dialog-confirm") !== null,
      ],
    ];
    const dismissals: [string, (user: User) => Promise<void>][] = [
      ["Escキー", (user) => user.keyboard("{Escape}")],
      ["背景の押下", (user) => user.click(backdrop())],
    ];
    const cases = openers.flatMap(([dialog, open, isOpen]) =>
      dismissals.map(
        ([how, dismiss]) => [dialog, how, open, isOpen, dismiss] as const,
      ),
    );

    it.each(cases)(
      "%sは、%sでそれだけが閉じ、チーム設定は残り、何も送らない",
      async (_dialog, _how, open, isOpen, dismiss) => {
        // Given
        const user = userEvent.setup();
        at("general");
        const rig = await show("admin", bothAdmins);
        await open(user);
        expect(isOpen()).toBe(true);

        // When
        await dismiss(user);

        // Then
        expect(isOpen()).toBe(false);
        expectOnlySettings();
        expect(window.location.hash).toBe(TEAM_SETTINGS_GENERAL_HASH);
        expect(rig.writeCount()).toBe(0);
      },
    );

    it.each(dismissals)(
      "確認の確定の応答待ち中は、%sで何も閉じない",
      async (_how, dismiss) => {
        // Given
        const user = userEvent.setup();
        at("general");
        await show("member", {}, ({ writes }) => {
          writes.remove_team_member.mockReturnValue(pending());
        });
        await leave(user);

        // When
        await dismiss(user);

        // Then
        expect(confirmDialog()).toBeInTheDocument();
        expect(querySettings()).not.toBeNull();
      },
    );

    it.each<[string, (user: User) => Promise<void>]>([
      [
        "「閉じる」",
        (user) =>
          user.click(noticeClose(t("operationFailure.changeMemberRole"))),
      ],
      ...dismissals,
    ])(
      "失敗の通知は、%sでそれだけが閉じ、チーム設定は残る",
      async (_how, dismiss) => {
        // Given
        const user = userEvent.setup();
        at("members");
        await show("admin", {}, ({ writes }) => {
          writes.set_team_member_role.mockResolvedValue(FAILED);
        });
        await chooseRole(user, "鈴木", "member", "admin");

        // When
        await dismiss(user);

        // Then
        expect(
          screen.queryByText(t("operationFailure.changeMemberRole")),
        ).toBeNull();
        expectOnlySettings();
        expect(window.location.hash).toBe(TEAM_SETTINGS_MEMBERS_HASH);
      },
    );
  });

  describe("閉じても続く操作", () => {
    type Confirmation = {
      operation: string;
      category: Category;
      write: "remove_team_member" | "delete_team" | "set_team_member_role";
      confirm: (user: User) => Promise<void>;
      text: string;
    };
    const confirmations: Confirmation[] = [
      {
        operation: "脱退",
        category: "general",
        write: "remove_team_member",
        confirm: leave,
        text: t("operationFailure.leaveTeam"),
      },
      {
        operation: "チームの削除",
        category: "general",
        write: "delete_team",
        confirm: deleteTeam,
        text: t("operationFailure.deleteTeam"),
      },
      {
        operation: "自分の降格",
        category: "members",
        write: "set_team_member_role",
        confirm: demoteSelf,
        text: t("operationFailure.changeMemberRole"),
      },
    ];
    const timings: [string, boolean][] = [
      ["閉じたまま", false],
      ["開き直した後", true],
    ];

    // 確定して応答を待ち、ブラウザの戻るで閉じる。
    async function confirmAndClose(
      user: User,
      { category, write, confirm }: Confirmation,
    ) {
      const rig = await show("admin", bothAdmins);
      const held = holdOnce(rig.writes[write]);
      await openByGear(user, category);
      await confirm(user);
      await closeByBack();
      return { rig, held };
    }

    it.each(
      confirmations.flatMap((confirmation) =>
        timings.map(
          ([when, reopen]) =>
            [confirmation.operation, when, confirmation, reopen] as const,
        ),
      ),
    )(
      "%sを確定して閉じ、%sに失敗が届いても表示せず、前の失敗を残さずに操作し直せる",
      async (_operation, _when, confirmation, reopen) => {
        // Given
        const user = userEvent.setup();
        const { rig, held } = await confirmAndClose(user, confirmation);
        if (reopen) await openByGear(user, confirmation.category);

        // When
        await held.reply(FAILED);

        // Then
        expect(dialogs()).toEqual(reopen ? [settings()] : []);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText(confirmation.text)).toBeNull();
        expect(rig.navigation.replace).not.toHaveBeenCalled();
        if (!reopen) await openByGear(user, confirmation.category);
        rig.writes[confirmation.write].mockImplementationOnce(pending);
        await confirmation.confirm(user);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText(confirmation.text)).toBeNull();
        expect(rig.writes[confirmation.write]).toHaveBeenCalledTimes(2);
      },
    );

    it.each(confirmations)(
      "$operationの応答待ち中に閉じて開き直すと、確認は戻らず、重ねて送れない",
      async (confirmation) => {
        // Given
        const user = userEvent.setup();
        const { rig } = await confirmAndClose(user, confirmation);

        // When
        await openByGear(user);

        // Then
        expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
        expect(roleButton("佐藤", "admin")).toBeDisabled();
        await chooseCategory(user, "general");
        expect(button(t("leaveTeam"))).toBeDisabled();
        expect(button(t("deleteTeam"))).toBeDisabled();
        expect(rig.writes[confirmation.write]).toHaveBeenCalledTimes(1);
      },
    );

    it("自分の降格が閉じた後に成功すると、通知は出ず、開き直すとメンバーの表示で、招待の操作が消える", async () => {
      // Given
      const user = userEvent.setup();
      const { held } = await confirmAndClose(user, confirmations[2]);

      // When
      await held.reply(ok());
      const noticed = dialogs();
      await openByGear(user);

      // Then
      expect(noticed).toEqual([]);
      expect(row("佐藤")).toHaveTextContent(t("memberRole.member"));
      expect(queryRoleButton("佐藤")).toBeNull();
      expect(inviteButton()).toBeNull();
    });

    it("確定せずに閉じて開き直すと、確認は戻らず、何も送らない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      await openByGear(user, "general");
      await user.click(button(t("leaveTeam")));

      // When
      await closeByBack();
      await openByGear(user, "general");

      // Then
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
      expectOnlySettings();
      expect(rig.writeCount()).toBe(0);
    });

    it("権限の切り替えと除外の応答待ち中に閉じて開き直すと、送った変更を示したままである", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", threeMembers, ({ writes }) => {
        writes.set_team_member_role.mockReturnValue(pending());
        writes.remove_team_member.mockReturnValue(pending());
      });
      await openByGear(user);
      await chooseRole(user, "鈴木", "member", "admin");
      await removeMember(user, "田中");
      await closeByBack();

      // When
      await openByGear(user);

      // Then
      expect(row("鈴木")).toHaveTextContent(t("memberRole.admin"));
      expect(screen.queryByText("田中")).toBeNull();
      expect(settings()).toHaveTextContent(t("memberCount", { count: "2" }));
    });

    it("閉じた後に届いた2件の失敗は、届いた順に1つの通知に並び、開き直すと元の表示である", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", threeMembers);
      const role = holdOnce(rig.writes.set_team_member_role);
      const removal = holdOnce(rig.writes.remove_team_member);
      await openByGear(user);
      await chooseRole(user, "鈴木", "member", "admin");
      await removeMember(user, "田中");
      await closeByBack();
      const first = t("operationFailure.removeMember");
      const second = t("operationFailure.changeMemberRole");

      // When
      await removal.reply(FAILED);
      await role.reply(FAILED);

      // Then
      expect(dialogs()).toHaveLength(1);
      const text = noticeDialog(first).textContent ?? "";
      expect(text).toContain(second);
      expect(text.indexOf(first)).toBeLessThan(text.indexOf(second));
      await user.click(noticeClose(first));
      await openByGear(user);
      expect(row("鈴木")).toHaveTextContent(t("memberRole.member"));
      expect(row("田中")).toBeInTheDocument();
    });

    it("通知が出ている間にブラウザの戻るで閉じても通知は残り、閉じた後は開き直しても出ない", async () => {
      // Given
      const user = userEvent.setup();
      await show("admin", {}, ({ writes }) => {
        writes.set_team_member_role.mockResolvedValue(FAILED);
      });
      await openByGear(user);
      await chooseRole(user, "鈴木", "member", "admin");
      const text = t("operationFailure.changeMemberRole");

      // When
      await closeByBack();

      // Then
      expectNoticeDialog(text);
      await user.click(noticeClose(text));
      await openByGear(user);
      expect(screen.queryByText(text)).toBeNull();
    });

    it("権限の切り替えの応答待ち中に閉じて別のチームの画面へ移った後の失敗は、表示しない", async () => {
      // Given
      const user = userEvent.setup();
      const otherId = "223e4567-e89b-12d3-a456-426614174000";
      const rig = await show("admin");
      const held = holdOnce(rig.writes.set_team_member_role);
      await openByGear(user);
      await chooseRole(user, "鈴木", "member", "admin");
      await closeByBack();
      rig.addTeam(teamWith("member", { id: otherId, name: "夕練" }));
      nav.pathname = teamPath(otherId);
      window.history.replaceState(null, "", teamPath(otherId));
      rig.navigation.prepare(
        rig.teams.prepare(new URL(teamPath(otherId), FAKE_ORIGIN)),
      );
      rig.update(<TeamScreen />);
      await settle();
      expect(header()).toHaveTextContent("夕練");

      // When
      await held.reply(FAILED);

      // Then
      expect(dialogs()).toEqual([]);
      expect(
        screen.queryByText(t("operationFailure.changeMemberRole")),
      ).toBeNull();
    });
  });

  describe("脱退と削除の後の移動", () => {
    const departures: [string, Role, (user: User) => Promise<void>][] = [
      ["脱退", "member", leave],
      ["チームの削除", "admin", deleteTeam],
    ];

    it.each(departures)(
      "%sに成功すると、チーム設定が積んだ履歴を戻してから、一覧へ1回置き換えで移る",
      async (_name, role, depart) => {
        // Given
        const user = userEvent.setup();
        const rig = await show(role);
        const calls = recordReplace(rig.navigation.replace);
        await openByGear(user, "general");
        const readsBefore = rig.reads.team.mock.calls.length;

        // When
        await depart(user);

        // Then
        await waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]).toEqual({ path: "/teams", hash: "", state: null });
        expect(rig.navigation.go).not.toHaveBeenCalled();
        expect(querySettings()).toBeNull();
        expect(rig.reads.team).toHaveBeenCalledTimes(readsBefore);
        expect(screen.queryByText(t("notFound"))).toBeNull();
        expect(header()).toHaveTextContent("朝練");
      },
    );

    it.each([
      ["閉じた後", false],
      ["閉じて開き直した後", true],
    ])("%sに脱退が成功しても、一覧へ移る", async (_name, reopen) => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      const calls = recordReplace(rig.navigation.replace);
      const held = holdOnce(rig.writes.remove_team_member);
      await openByGear(user, "general");
      await leave(user);
      await closeByBack();
      if (reopen) await openByGear(user, "general");

      // When
      await held.reply(ok());

      // Then
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]).toEqual({ path: "/teams", hash: "", state: null });
      expect(querySettings()).toBeNull();
      expect(window.location.pathname).toBe(teamPath(TEAM_ID));
    });

    it("全体の設定の項目に居る間に脱退が成功すると、そのハッシュと履歴を変えずに移る", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("member");
      const calls = recordReplace(rig.navigation.replace);
      const held = holdOnce(rig.writes.remove_team_member);
      await openByGear(user, "general");
      await leave(user);
      await closeByBack();
      window.history.pushState(
        { settingsDepth: 1 },
        "",
        `${teamPath(TEAM_ID)}${SETTINGS_ACCOUNT_HASH}`,
      );
      const go = vi.spyOn(window.history, "go");

      // When
      await held.reply(ok());

      // Then
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0].hash).toBe(SETTINGS_ACCOUNT_HASH);
      expect(go).not.toHaveBeenCalled();
    });

    it("成功した後、画面が移る前に開き直すと、脱退も削除も押せない", async () => {
      // Given
      const user = userEvent.setup();
      const rig = await show("admin", bothAdmins);
      await openByGear(user, "general");
      await leave(user);
      await waitFor(() => expect(querySettings()).toBeNull());
      // 偽の移動は画面を替えないため、開き直すときの読み直しは届かないことにする。
      rig.reads.team.mockReturnValue(pending());

      // When
      await openByGear(user, "general");

      // Then
      expect(button(t("leaveTeam"))).toBeDisabled();
      expect(button(t("deleteTeam"))).toBeDisabled();
    });
  });
});
