import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "./fixtures";
import { waitForHydration } from "./helpers/auth";
import { createPreparedUser } from "./helpers/round-fixtures";
import { createOtherUser, createTeam, nameUser } from "./helpers/teams";

const t = translatorFor("teams");
const profileText = translatorFor("profile");
const invitationText = translatorFor("invitation");
const sharedText = translatorFor("shared");

const TEAM_URL = /\/teams\/[0-9a-f-]{36}$/;
// 招待コードは、紛らわしい文字を除く英大文字と数字の12文字で、表示は4文字ごとに「-」で区切る。
const INVITE_CODE =
  /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}$/;

// 全てのテストは使い捨てのユーザーで前提を作る。
test.use({ storageState: { cookies: [], origins: [] } });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const teamHeading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1 }).filter({ hasText: name });
const memberRow = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ hasText: name });
// 名前の編集のボタンは、名前を見える文字と読み上げ名に持つ。
const userNameButton = (page: Page, name: string) => button(page, name);

const teamNameButton = (page: Page, name: string) =>
  page
    .getByRole("heading", { level: 1 })
    .getByRole("button", { name, exact: true });
// 権限のボタンは、今の権限を見える文字に持つ。
const roleButton = (page: Page, name: string, role: "admin" | "member") =>
  memberRow(page, name)
    .getByRole("combobox", { name: t("memberRoleLabel"), exact: true })
    .filter({ hasText: t(`memberRole.${role}`) });
// 行の「チームから除外」のメニューのトリガー。
const menuButton = (page: Page, name: string) =>
  memberRow(page, name).getByRole("button", {
    name: t("memberMenuLabel"),
    exact: true,
  });

// 権限の選択欄から、権限を選ぶ。
async function chooseRole(
  page: Page,
  name: string,
  from: "admin" | "member",
  to: "admin" | "member",
) {
  await roleButton(page, name, from).click();
  await page
    .getByRole("option", { name: t(`memberRole.${to}`), exact: true })
    .click();
}

// メンバーのメニューから、チームから除外する。
async function removeMember(page: Page, name: string) {
  await menuButton(page, name).click();
  await page.getByRole("menuitem", { name: t("removeMember") }).click();
}

// 招待のダイアログの、招待コードの表示。
const inviteCodeShown = (page: Page) => page.getByTestId("invite-code");

// 一覧の「参加」から、招待コードを入れて参加の画面へ進む。
async function enterInviteCode(page: Page, code: string) {
  await button(page, t("joinTeam")).click();
  await page.getByLabel(invitationText("codeLabel")).fill(code);
  await button(page, invitationText("next")).click();
}

// 確認のダイアログの確定を押す。
const confirm = (page: Page) =>
  page.getByTestId("confirm-dialog-confirm").click();

test("ユーザー名を決めていない利用者が一覧の「チームに参加」を押すと、コードの入力より先にユーザー名の設定が開き、名前を決めるとコードの入力へ進む", async ({
  page,
}) => {
  await createPreparedUser(page, "e2e-team-join-name-first");
  await page.goto("/teams");
  await waitForHydration(page);

  await button(page, t("joinTeam")).click();
  await expect(
    page.getByRole("dialog", { name: profileText("setupTitle") }),
  ).toBeVisible();
  await expect(page.getByLabel(invitationText("codeLabel"))).toHaveCount(0);

  await page
    .getByRole("textbox", { name: profileText("userName") })
    .fill("佐藤");
  await button(page, profileText("setupSubmit")).click();
  await expect(page.getByLabel(invitationText("codeLabel"))).toBeVisible();
});

test("ユーザー名を決めていない利用者が一覧の「チームを作成」で名前を決めてチームを作り、招待コードを発行すると、再読み込みの後も同じコードと管理者の権限が出て、一覧にチームと名前が出る", async ({
  page,
}) => {
  await createPreparedUser(page, "e2e-team-create");
  await page.goto("/teams");
  await waitForHydration(page);
  await expect(
    userNameButton(page, profileText("userNamePlaceholder")),
  ).toBeVisible();

  // 「チームを作成」を押すと、チーム名の入力より先にユーザー名の設定が開く。
  await button(page, t("createTeam")).click();
  await expect(
    page.getByRole("dialog", { name: profileText("setupTitle") }),
  ).toBeVisible();

  // ユーザー名を決めると、チーム名の入力へ進む。
  await page
    .getByRole("textbox", { name: profileText("userName") })
    .fill("佐藤");
  await button(page, profileText("setupSubmit")).click();
  await expect(
    page.getByRole("dialog", { name: profileText("setupTitle") }),
  ).toHaveCount(0);

  // チーム名を入れて作成を押し、作ったチームの画面へ進む。
  await page.getByLabel(t("teamName")).fill("朝練");
  await button(page, t("create")).click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();

  // 招待のダイアログで有効期間に「無期限」を選んでコードを発行し、コードとQRコードと、期限の位置の「無期限」を確かめる。
  await button(page, t("invite")).click();
  await page
    .getByRole("combobox", { name: invitationText("periodLabel") })
    .click();
  await page
    .getByRole("option", {
      name: invitationText("period.unlimited"),
      exact: true,
    })
    .click();
  await button(page, invitationText("issue")).click();
  await expect(inviteCodeShown(page)).toHaveText(INVITE_CODE);
  await expect(
    page.getByText(invitationText("period.unlimited")),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: invitationText("qrLabel") }),
  ).toBeVisible();
  const issued = await inviteCodeShown(page).innerText();

  // 再読み込みして、同じコードと自分の管理者の権限を確かめる。
  await page.reload();
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.admin"));
  await button(page, t("invite")).click();
  await expect(inviteCodeShown(page)).toHaveText(issued);
  await expect(
    page.getByText(invitationText("period.unlimited")),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // 「戻る」で一覧へ移り、作ったチームと決めた名前を確かめる。
  await page.getByRole("link", { name: t("back") }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByRole("link", { name: "朝練" })).toBeVisible();
  await expect(userNameButton(page, "佐藤")).toBeVisible();
});

test("名前を決めた利用者が招待コードを入れて参加の画面でチームを確かめて参加すると管理者の操作がないチームの画面へ移り、確認して脱退すると一覧に所属がなくなる", async ({
  page,
}) => {
  const admin = await createOtherUser("e2e-team-admin");
  await nameUser(admin, "鈴木");
  const { inviteCode } = await createTeam(admin, "朝練");
  const joiner = await createPreparedUser(page, "e2e-team-join");
  await nameUser(joiner, "佐藤");
  await page.goto("/teams");
  await waitForHydration(page);

  // 一致しないコードを入れると、招待が使えない表示になる。
  await enterInviteCode(page, "ZZZZ-ZZZZ-ZZZZ");
  await expect(page).toHaveURL(/\/teams\/join\?invite=ZZZZ-ZZZZ-ZZZZ$/);
  await expect(page.getByText(invitationText("unmatched"))).toBeVisible();

  // 「チーム一覧へ」で一覧へ戻る。
  await page.getByRole("link", { name: t("toList") }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByText(t("noTeams"))).toBeVisible();

  // ハイフンで区切った小文字の形のコードを入れて、チームを確かめる。
  const typed = inviteCode.toLowerCase().replace(/(.{4})(?=.)/g, "$1-");
  await enterInviteCode(page, typed);
  await expect(page).toHaveURL(`/teams/join?invite=${typed}`);
  await expect(page.getByText("朝練", { exact: true })).toBeVisible();
  await expect(page.getByText(t("joinTargetAdmins"))).toBeVisible();
  await expect(page.getByText("鈴木", { exact: true })).toBeVisible();
  await expect(page.getByText(t("memberCount", { count: "1" }))).toBeVisible();

  // 参加の画面を再読み込みしても同じチームを確かめられ、参加するとチームの画面へ進む。
  await page.reload();
  await expect(page.getByText("朝練", { exact: true })).toBeVisible();
  await button(page, invitationText("join")).click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.member"));
  for (const target of [
    button(page, t("invite")),
    button(page, t("deleteTeam")),
    teamNameButton(page, "朝練"),
    roleButton(page, "鈴木", "admin"),
    menuButton(page, "鈴木"),
  ]) {
    await expect(target).toHaveCount(0);
  }

  // ブラウザの戻るは、参加の画面でなく一覧へ移る。
  await page.goBack();
  await expect(page).toHaveURL(/\/teams$/);

  // チームの画面へ入り直し、脱退を確認して確定する。
  await page.getByRole("link", { name: "朝練" }).click();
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

  // チームの画面で名前を押して開くダイアログで保存し、再読み込みしても残る。
  await page.goto(`/teams/${teamId}`);
  await teamNameButton(page, "朝練").click();
  await page.getByRole("textbox", { name: t("teamName") }).fill("夜練");
  await button(page, sharedText("nameSave")).click();
  await expect(teamHeading(page, "夜練")).toBeVisible();
  await page.reload();
  await expect(teamHeading(page, "夜練")).toBeVisible();

  // メンバーを管理者にして、メンバーに戻す(確認のダイアログは出ない)。
  await chooseRole(page, "鈴木", "member", "admin");
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.admin"));
  await chooseRole(page, "鈴木", "admin", "member");
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.member"));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 招待のダイアログで無効化すると、コードが消えて発行のボタンが出る。発行し直すと別のコードが出る(どちらも確認のダイアログは出ない)。
  await button(page, t("invite")).click();
  const before = await inviteCodeShown(page).innerText();
  await button(page, invitationText("invalidate")).click();
  await expect(inviteCodeShown(page)).toHaveCount(0);
  await button(page, invitationText("issue")).click();
  await expect(inviteCodeShown(page)).toHaveText(INVITE_CODE);
  await expect(inviteCodeShown(page)).not.toHaveText(before);
  await expect(page.getByTestId("confirm-dialog-confirm")).toHaveCount(0);
  await page.keyboard.press("Escape");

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
    page.getByRole("option", { name: t("memberRole.admin"), exact: true }),
  ).toBeVisible();

  // 選択を閉じる操作を挟まず、同じ行のメニューを押して「チームから除外」を選ぶと、行が消える。
  await menuButton(page, "鈴木").click();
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
  await menuButton(page, "鈴木").click();
  await expect(
    page.getByRole("menuitem", { name: t("removeMember") }),
  ).toBeVisible();

  // メニューを閉じる操作を挟まず、同じ行の権限の選択を押して「管理者」を選ぶと、権限が管理者になる。
  await roleButton(page, "鈴木", "member").click();
  await page
    .getByRole("option", { name: t("memberRole.admin"), exact: true })
    .click();
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.admin"));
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
