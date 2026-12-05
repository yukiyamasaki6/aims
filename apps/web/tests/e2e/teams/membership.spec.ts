import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { createPreparedUser } from "../helpers/round-fixtures";
import {
  createOtherUser,
  createTeam,
  nameUser,
  promoteToAdmin,
  teamNamesOf,
} from "../helpers/teams";

const t = translatorFor("teams");

const TEAM_URL = /\/teams\/[0-9a-f-]{36}$/;
// 招待コードは、紛らわしい文字を除く英大文字と数字の12文字で、表示は4文字ごとに「-」で区切る。
const INVITE_CODE =
  /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}$/;

// 全てのテストは使い捨てのユーザーで前提を作る。
test.use({ storageState: { cookies: [], origins: [] } });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
// 管理者の画面の見出しは、編集のボタンの名前「チーム名を編集: {name}」を読み上げ名に持つため、部分一致で探す。
const teamHeading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
const memberRow = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ hasText: name });
const userNameButton = (page: Page, name: string) =>
  button(page, t("userNameEditNamed", { name }));

const teamNameButton = (page: Page, name: string) =>
  button(page, t("teamNameEditNamed", { name }));
const roleButton = (page: Page, name: string, role: "admin" | "member") =>
  button(page, t("memberRoleLabel", { name, role: t(`memberRole.${role}`) }));

// 権限のプルダウンから、権限を選ぶ。
async function chooseRole(
  page: Page,
  name: string,
  from: "admin" | "member",
  to: "admin" | "member",
) {
  await roleButton(page, name, from).click();
  await page
    .getByRole("menuitem", { name: t(`memberRole.${to}`), exact: true })
    .click();
}

// メンバーのメニューから、チームから除外する。
async function removeMember(page: Page, name: string) {
  await button(page, t("memberMenuLabel", { name })).click();
  await page.getByRole("menuitem", { name: t("removeMember") }).click();
}

// ユーザー名の設定の入力(名前の欄と「交流を開始」)が無い。
async function expectNoUserNameSetup(page: Page) {
  await expect(
    page.getByRole("textbox", { name: t("userName"), exact: true }),
  ).toHaveCount(0);
  await expect(button(page, t("userNameStart"))).toHaveCount(0);
}

// 追加の画面が、空の名前の欄と「交流を開始」だけを出し、加入と作成の区画を出さない。
async function expectUserNameSetupOnly(page: Page) {
  await expect(
    page.getByRole("textbox", { name: t("userName"), exact: true }),
  ).toHaveValue("");
  await expect(button(page, t("userNameStart"))).toBeVisible();
  await expect(page.getByLabel(t("inviteCode"))).toHaveCount(0);
  await expect(page.getByLabel(t("teamName"))).toHaveCount(0);
  await expect(button(page, t("joinOtherTeam"))).toHaveCount(0);
  await expect(button(page, t("createOwnTeam"))).toHaveCount(0);
}

// 追加の画面が、加入と作成の区画を出し、ユーザー名の設定の入力を出さない。
async function expectAddSections(page: Page) {
  await expect(page.getByLabel(t("inviteCode"))).toBeVisible();
  await expect(page.getByLabel(t("teamName"))).toBeVisible();
  await expect(button(page, t("joinOtherTeam"))).toBeVisible();
  await expect(button(page, t("createOwnTeam"))).toBeVisible();
  await expectNoUserNameSetup(page);
}

// 確認のダイアログの確定を押す。
const confirm = (page: Page) =>
  page.getByTestId("confirm-dialog-confirm").click();

test("ユーザー名を決めていない利用者は、一覧で「未設定」の編集ボタンが出て、追加の画面でユーザー名を設定でき、続けてチームを作って招待コードを発行すると、再読み込みの後もコードと管理者の権限が出て、一覧にチームと名前が出る", async ({
  page,
}) => {
  await createPreparedUser(page, "e2e-team-create");

  // 一覧を開くと、移らずに一覧が表示され、ユーザー名は「未設定」の編集ボタンになり、設定の入力は表示されない。
  await page.goto("/teams");
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByText(t("noTeams"))).toBeVisible();
  await expect(button(page, t("userNameEdit"))).toHaveText(
    t("userNamePlaceholder"),
  );
  await expectNoUserNameSetup(page);

  // 「チームに参加」で追加の画面へ入ると、設定の入力だけが表示される(加入と作成の区画は表示されない)。
  await page.getByRole("link", { name: t("addTeam") }).click();
  await expect(page).toHaveURL(/\/teams\/new$/);
  await expectUserNameSetupOnly(page);

  // ユーザー名を入れて「交流を開始」を押すと、追加の画面(加入と作成の区画)が表示される。
  await page.getByLabel(t("userName")).fill("佐藤");
  await button(page, t("userNameStart")).click();
  await expectAddSections(page);

  // 再読み込みしても、設定の入力は表示されない(名前が保存されている)。
  await page.reload();
  await expectAddSections(page);

  // 「戻る」で一覧へ移り、ユーザー名、見出し、「チームに参加」、空の表示を確かめる。
  await page.getByRole("link", { name: t("back") }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(userNameButton(page, "佐藤")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: t("joinedTeamsHeading") }),
  ).toBeVisible();
  await expect(page.getByText(t("noTeams"))).toBeVisible();

  // 「チームに参加」で追加の画面へ入り直し、加入と作成の区画が同時に表示される。
  await page.getByRole("link", { name: t("addTeam") }).click();
  await expect(page).toHaveURL(/\/teams\/new$/);
  await expect(page.getByLabel(t("inviteCode"))).toBeVisible();
  await expect(page.getByLabel(t("teamName"))).toBeVisible();

  // チーム名を入れてチームを作り、作ったチームの画面へ進む。
  await page.getByLabel(t("teamName")).fill("朝練");
  await button(page, t("createOwnTeam")).click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();

  // 招待コードを発行して、コードが表示されることを確かめる。
  await button(page, t("inviteCodeIssue")).click();
  const code = page.getByText(INVITE_CODE);
  await expect(code).toBeVisible();
  const issued = await code.innerText();

  // 再読み込みして、同じコードと自分の管理者の権限を確かめる。
  await page.reload();
  await expect(page.getByText(issued, { exact: true })).toBeVisible();
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.admin"));

  // 「戻る」で一覧へ移り、作ったチームと決めた名前を確かめる。
  await page.getByRole("link", { name: t("back") }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByRole("link", { name: "朝練" })).toBeVisible();
  await expect(userNameButton(page, "佐藤")).toBeVisible();
});

test("ユーザー名を決めていない利用者は、存在しないチームの画面ではそのまま見つからない表示になり、追加の画面では設定の入力だけが表示され、名前を決めると追加の画面が表示される", async ({
  page,
}) => {
  await createPreparedUser(page, "e2e-team-gate");

  // 存在しないチームのURLでは、移らず、設定の入力ではなく「チームが見つかりません。」が表示される。
  const missing = crypto.randomUUID();
  await page.goto(`/teams/${missing}`);
  await expect(page).toHaveURL(new RegExp(`/teams/${missing}$`));
  await expect(page.getByText(t("notFound"))).toBeVisible();
  await expectNoUserNameSetup(page);

  // 追加の画面を直接開くと、追加の区画は表示されず、設定の入力が表示される(移動しない)。
  await page.goto("/teams/new");
  await expect(page).toHaveURL(/\/teams\/new$/);
  await expectUserNameSetupOnly(page);

  // 名前を決めると、追加の画面が表示される。
  await page.getByLabel(t("userName")).fill("佐藤");
  await button(page, t("userNameStart")).click();
  await expect(page.getByLabel(t("inviteCode"))).toBeVisible();
  await expect(page).toHaveURL(/\/teams\/new$/);

  // 追加の画面の「戻る」で、一覧へ移る。
  await page.getByRole("link", { name: t("back") }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByText(t("noTeams"))).toBeVisible();
});

test("名前を決めた利用者が追加の画面で招待コードで加入すると管理者の操作がないチームの画面へ移り、確認して脱退すると一覧に所属がなくなる", async ({
  page,
}) => {
  const admin = await createOtherUser("e2e-team-admin");
  await nameUser(admin, "鈴木");
  const { inviteCode } = await createTeam(admin, "朝練");
  const joiner = await createPreparedUser(page, "e2e-team-join");
  await nameUser(joiner, "佐藤");

  // 追加の画面で招待コードを入れて、加入先の画面へ進む。
  await page.goto("/teams/new");

  // 一致しないコードは、欄が不正の状態になり、欄の下に不一致の文が出て、入力が残る。
  const codeField = page.getByLabel(t("inviteCode"));
  await codeField.fill("ZZZZ-ZZZZ-ZZZZ");
  await button(page, t("joinOtherTeam")).click();
  await expect(codeField).toHaveAttribute("aria-invalid", "true");
  await expect(codeField).toHaveAccessibleDescription(t("noMatchFailure"));
  await expect(page.getByText(t("noMatchFailure"))).toBeVisible();
  await expect(codeField).toHaveValue("ZZZZ-ZZZZ-ZZZZ");

  // ハイフンで区切った小文字の形のコードで加入できる。
  const typed = inviteCode.toLowerCase().replace(/(.{4})(?=.)/g, "$1-");
  await page.getByLabel(t("inviteCode")).fill(typed);
  await button(page, t("joinOtherTeam")).click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.member"));
  await expect(button(page, t("leaveTeam"))).toBeVisible();
  await expect(page.getByText(inviteCode)).toHaveCount(0);
  for (const name of [
    t("inviteCodeIssue"),
    t("inviteCodeDelete"),
    t("deleteTeam"),
    teamNameButton(page, "朝練"),
    roleButton(page, "鈴木", "admin"),
    t("memberMenuLabel", { name: "鈴木" }),
  ]) {
    const target = typeof name === "string" ? button(page, name) : name;
    await expect(target).toHaveCount(0);
  }

  // 脱退を確認して確定し、一覧に所属するチームがないことを確かめる。
  await button(page, t("leaveTeam")).click();
  await confirm(page);
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByText(t("noTeams"))).toBeVisible();
});

test("管理者がチーム名を変え、メンバーの権限を切り替え、外し、チームを削除すると、各結果が表示されて一覧からチームがなくなる", async ({
  page,
}) => {
  const admin = await createPreparedUser(page, "e2e-team-manage");
  const member = await createOtherUser("e2e-team-member");
  await nameUser(admin, "佐藤");
  await nameUser(member, "鈴木");
  const { teamId } = await createTeam(admin, "朝練", [member]);

  // チームの画面で名前を押して変え、Enterで確定し、再読み込みしても残る。
  await page.goto(`/teams/${teamId}`);
  await teamNameButton(page, "朝練").click();
  await page.getByRole("textbox", { name: t("teamName") }).fill("夜練");
  await page.keyboard.press("Enter");
  await expect(teamHeading(page, "夜練")).toBeVisible();
  await page.reload();
  await expect(teamHeading(page, "夜練")).toBeVisible();

  // メンバーを管理者にして、メンバーに戻す(確認のダイアログは出ない)。
  await chooseRole(page, "鈴木", "member", "admin");
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.admin"));
  await chooseRole(page, "鈴木", "admin", "member");
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.member"));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 招待コードを無効化すると、コードが消えて「招待コードを発行」が出る。発行し直すとコードが出る(どちらも確認のダイアログは出ない)。
  await button(page, t("inviteCodeDelete")).click();
  await expect(page.getByText(INVITE_CODE)).toHaveCount(0);
  await expect(button(page, t("inviteCodeIssue"))).toBeVisible();
  await button(page, t("inviteCodeIssue")).click();
  await expect(page.getByText(INVITE_CODE)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // チームから外すと、行が消えて、人数が減る。
  await expect(page.getByText(t("memberCount", { count: "2" }))).toBeVisible();
  await removeMember(page, "鈴木");
  await expect(memberRow(page, "鈴木")).toHaveCount(0);
  await expect(page.getByText(t("memberCount", { count: "1" }))).toBeVisible();

  // チームを削除して、一覧にチームがないことを確かめる。
  await button(page, t("deleteTeam")).click();
  await confirm(page);
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByText(t("noTeams"))).toBeVisible();
});

test("管理者がメンバーの権限の選択を開いたまま、その行のメニューを1回押して「チームから除外」を選ぶと、そのメンバーが一覧から消える", async ({
  page,
}) => {
  const admin = await createPreparedUser(page, "e2e-team-role-open");
  const member = await createOtherUser("e2e-team-role-open-member");
  await nameUser(admin, "佐藤");
  await nameUser(member, "鈴木");
  const { teamId } = await createTeam(admin, "朝練", [member]);

  // 鈴木の権限の選択を開く。
  await page.goto(`/teams/${teamId}`);
  await roleButton(page, "鈴木", "member").click();
  await expect(
    page.getByRole("menuitem", { name: t("memberRole.admin"), exact: true }),
  ).toBeVisible();

  // 選択を閉じる操作を挟まず、同じ行のメニューを押して「チームから除外」を選ぶと、行が消える。
  await button(page, t("memberMenuLabel", { name: "鈴木" })).click();
  await page.getByRole("menuitem", { name: t("removeMember") }).click();
  await expect(memberRow(page, "鈴木")).toHaveCount(0);
  await expect(page.getByText(t("memberCount", { count: "1" }))).toBeVisible();
});

test("管理者がメンバーの行のメニューを開いたまま、その行の権限の選択を1回押して「管理者」を選ぶと、そのメンバーが管理者になる", async ({
  page,
}) => {
  const admin = await createPreparedUser(page, "e2e-team-menu-open");
  const member = await createOtherUser("e2e-team-menu-open-member");
  await nameUser(admin, "佐藤");
  await nameUser(member, "鈴木");
  const { teamId } = await createTeam(admin, "朝練", [member]);

  // 鈴木の行のメニューを開く。
  await page.goto(`/teams/${teamId}`);
  await button(page, t("memberMenuLabel", { name: "鈴木" })).click();
  await expect(
    page.getByRole("menuitem", { name: t("removeMember") }),
  ).toBeVisible();

  // メニューを閉じる操作を挟まず、同じ行の権限の選択を押して「管理者」を選ぶと、権限が管理者になる。
  await roleButton(page, "鈴木", "member").click();
  await page
    .getByRole("menuitem", { name: t("memberRole.admin"), exact: true })
    .click();
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.admin"));
});

test("管理者が2人のチームで、管理者の1人が自分をメンバーにすると、画面に留まり、管理者の操作が消える", async ({
  page,
}) => {
  const self = await createPreparedUser(page, "e2e-team-demote");
  const other = await createOtherUser("e2e-team-demote-other");
  await nameUser(self, "佐藤");
  await nameUser(other, "鈴木");
  const { teamId } = await createTeam(self, "朝練", [other]);
  await promoteToAdmin(self, teamId, other);

  // 自分の行の権限のプルダウンで「メンバー」を選び、確認のダイアログで確定する。
  await page.goto(`/teams/${teamId}`);
  await chooseRole(page, "佐藤", "admin", "member");
  await confirm(page);

  // 画面に留まり、権限が「メンバー」になり、管理者の操作が消える。
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.member"));
  await expect(page).toHaveURL(new RegExp(`/teams/${teamId}$`));
  await expect(button(page, t("deleteTeam"))).toHaveCount(0);
  await expect(page.getByText(t("inviteCode"))).toHaveCount(0);
  await expect(teamNameButton(page, "朝練")).toHaveCount(0);
});

test("チームの作成の応答が届かなくても、同じ追加の画面でやり直すとチームの画面へ移り、チームは1つだけできる", async ({
  page,
}) => {
  const user = await createPreparedUser(page, "e2e-team-retry");
  await nameUser(user, "佐藤");
  // 1回目は要求をサーバーへ届けてから、応答だけを落とす。
  let requests = 0;
  await page.context().route("**/rest/v1/rpc/create_team", async (route) => {
    requests += 1;
    if (requests > 1) return route.continue();
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort("failed");
  });

  // 追加の画面でチームを作り、失敗の文言が作成の区画のボタンの下に出て(加入の区画には出ない)、入力が残ることを確かめる。
  await page.goto("/teams/new");
  await page.getByLabel(t("teamName")).fill("朝練");
  await button(page, t("createOwnTeam")).click();
  const createSection = page
    .locator("form")
    .filter({ has: button(page, t("createOwnTeam")) });
  const joinSection = page
    .locator("form")
    .filter({ has: button(page, t("joinOtherTeam")) });
  await expect(
    createSection
      .getByRole("alert")
      .filter({ hasText: t("operationFailure.createTeam") }),
  ).toBeVisible();
  await expect(joinSection.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel(t("teamName"))).toHaveValue("朝練");
  expect(await teamNamesOf(user)).toEqual(["朝練"]);

  // 同じ追加の画面でやり直して、チームの画面へ移る。
  await button(page, t("createOwnTeam")).click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();
  expect(requests).toBe(2);
  expect(await teamNamesOf(user)).toEqual(["朝練"]);
});

test("名前を決めた利用者が一覧でユーザー名を押して変え、入力欄の外を押すと、新しい名前が表示され、再読み込みしても新しい名前である", async ({
  page,
}) => {
  const user = await createPreparedUser(page, "e2e-team-rename-user");
  await nameUser(user, "佐藤");
  await page.goto("/teams");

  // 名前を押して入力欄で変え、入力欄の外(見出し)を押して確定する。
  await userNameButton(page, "佐藤").click();
  await page.getByRole("textbox", { name: t("userName") }).fill("鈴木");
  await teamHeading(page, t("title")).click();
  await expect(userNameButton(page, "鈴木")).toBeVisible();

  // 再読み込みしても新しい名前である(DBに保存されている)。
  await page.reload();
  await expect(userNameButton(page, "鈴木")).toBeVisible();
});

test("チームの一覧の行を押すと、そのチームの画面が表示される", async ({
  page,
}) => {
  const admin = await createPreparedUser(page, "e2e-team-row");
  await nameUser(admin, "佐藤");
  const { teamId } = await createTeam(admin, "朝練");
  await page.goto("/teams");

  await page.getByRole("link", { name: "朝練" }).click();

  await expect(page).toHaveURL(new RegExp(`/teams/${teamId}$`));
  await expect(teamHeading(page, "朝練")).toBeVisible();
});

test("所属していないチームのURLを開くと見つからない表示になり、「戻る」を押すとチームの一覧が表示される", async ({
  page,
}) => {
  const admin = await createOtherUser("e2e-team-hidden");
  await nameUser(admin, "鈴木");
  const { teamId } = await createTeam(admin, "他のチーム");
  const outsider = await createPreparedUser(page, "e2e-team-outsider");
  await nameUser(outsider, "佐藤");
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByText(t("notFound"))).toBeVisible();

  await page.getByRole("link", { name: t("back") }).click();

  await expect(page).toHaveURL(/\/teams$/);
  await expect(teamHeading(page, t("title"))).toBeVisible();
  await expect(page.getByText(t("noTeams"))).toBeVisible();
});
