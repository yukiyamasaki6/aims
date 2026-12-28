import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "./fixtures";
import { waitForHydration } from "./helpers/auth";
import { collectHydrationErrors } from "./helpers/hydration";
import { expectMoveLine } from "./helpers/move-line";
import { createPreparedUser } from "./helpers/round-fixtures";
import { createOtherUser, createTeam, nameUser } from "./helpers/teams";

const t = translatorFor("teams");
const profileText = translatorFor("profile");
const invitationText = translatorFor("invitation");
const sharedText = translatorFor("shared");
const navigationText = translatorFor("navigation");

// 要件に定めた文言。
const JOIN_SCREEN_TITLE = "チームに参加";
const SHARING_NOTE = /互いにラウンドを閲覧できます/;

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

const teamSettings = (page: Page) =>
  page.getByRole("dialog", { name: t("teamSettings"), exact: true });
const teamSettingsCategory = (page: Page, category: "members" | "general") =>
  teamSettings(page).getByRole("link", { name: t(category), exact: true });
// チーム設定の分類「全般」の、管理者が押せるチームの名前の行。
const teamNameRow = (page: Page, name: string) =>
  teamSettings(page).getByRole("link", {
    name: new RegExp(`^${t("teamName")}.*${name}`),
  });
const teamNameField = (page: Page) =>
  teamSettings(page).getByRole("textbox", { name: t("teamName") });

// ヘッダーからチーム設定を開き、分類を選ぶ。
async function openTeamSettings(
  page: Page,
  category: "members" | "general" = "members",
) {
  await button(page, t("teamSettings")).click();
  await expect(teamSettings(page)).toBeVisible();
  if (category === "general")
    await teamSettingsCategory(page, "general").click();
}

async function closeTeamSettings(page: Page) {
  await teamSettings(page)
    .getByRole("button", { name: t("close"), exact: true })
    .click();
  await expect(teamSettings(page)).toHaveCount(0);
}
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

// 権限の変更と除外は、応答を待たずに表示へ反映されるため、サーバーの成功を応答で確かめる。
async function expectServerSuccess(
  page: Page,
  rpc: "set_team_member_role" | "remove_team_member",
  operate: () => Promise<void>,
) {
  const responded = page.waitForResponse(`**/rest/v1/rpc/${rpc}`);
  await operate();
  expect((await responded).ok()).toBe(true);
}

// 招待のダイアログの、招待コードの表示。
const inviteCodeShown = (page: Page) => page.getByTestId("invite-code");

// 左のパネルの縦の列(画面は広い幅)。「チーム」の見出し、所属するチームの行、「チームに参加」を持つ。
const panel = (page: Page) => page.getByRole("complementary");
const panelTeam = (page: Page, name: string) =>
  panel(page).getByRole("link", { name, exact: true });

const panelHeading = (page: Page) =>
  panel(page).getByRole("button", { name: "チーム", exact: true });
const panelJoin = (page: Page) => panelTeam(page, JOIN_SCREEN_TITLE);

// /teamsの招待コードの欄にコードを入れて、参加の画面へ進む。
async function enterInviteCode(page: Page, code: string) {
  await page.getByLabel(invitationText("codeLabel")).fill(code);
  await button(page, invitationText("join")).click();
}

// 確認のダイアログの確定を押す。
const confirm = (page: Page) =>
  page.getByTestId("confirm-dialog-confirm").click();

test("ユーザー名を決めていない利用者がチーム名を入れて作成し、名前を決めて「設定して作成」を押すと、左パネルにチームが出て、招待コードを発行すると再読み込みの後も同じコードと管理者の権限が出る", async ({
  page,
}) => {
  await createPreparedUser(page, "e2e-team-create");
  await page.goto("/teams");
  await waitForHydration(page);

  // チーム名を入れて作成を押すと、ユーザー名の設定が開く。
  await page.getByLabel(t("teamName")).fill("朝練");
  await button(page, t("create")).click();
  await expect(
    page.getByRole("dialog", { name: profileText("setupTitle") }),
  ).toBeVisible();

  // ユーザー名を決めて「設定して作成」を押すと、そのまま作ったチームの画面へ進む。
  await page
    .getByRole("textbox", { name: profileText("userName") })
    .fill("佐藤");
  await button(page, "設定して作成").click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();
  await expect(panelTeam(page, "朝練")).toBeVisible();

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
  await openTeamSettings(page);
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.admin"));
  await closeTeamSettings(page);
  await button(page, t("invite")).click();
  await expect(inviteCodeShown(page)).toHaveText(issued);
  await expect(
    page.getByText(invitationText("period.unlimited")),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // 左パネルで、開いているチームの行が現在地であることを確かめる。
  await expect(panelTeam(page, "朝練")).toHaveAttribute("aria-current", "page");
});

test("名前を決めた利用者が招待コードを入れて参加の画面でチームを確かめて参加すると管理者の操作がないチームの画面へ移り、左パネルにチームが出て、確認して脱退すると行がなくなる", async ({
  page,
}) => {
  const admin = await createOtherUser("e2e-team-admin");
  await nameUser(admin, "鈴木");
  const { teamId, inviteCode } = await createTeam(admin, "朝練");
  const joiner = await createPreparedUser(page, "e2e-team-join");
  await nameUser(joiner, "佐藤");
  await page.goto("/teams");
  await waitForHydration(page);

  // 一致しないコードを入れると、招待が使えない表示になる。
  await enterInviteCode(page, "ZZZZ-ZZZZ-ZZZZ");
  await expect(page).toHaveURL(/\/teams\/join\?invite=ZZZZ-ZZZZ-ZZZZ$/);
  await expect(page.getByText(invitationText("unmatched"))).toBeVisible();

  // 「招待コードを入力」で/teamsへ戻る。
  await page.getByRole("link", { name: t("toList") }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(panelTeam(page, "朝練")).toHaveCount(0);

  // ハイフンで区切った小文字の形のコードを入れて、チームを確かめる。
  const typed = inviteCode.toLowerCase().replace(/(.{4})(?=.)/g, "$1-");
  await enterInviteCode(page, typed);
  await expect(page).toHaveURL(`/teams/join?invite=${typed}`);
  await expect(page.getByText("朝練", { exact: true })).toBeVisible();
  await expect(page.getByText(t("joinTargetAdmins"))).toBeVisible();
  await expect(page.getByText("鈴木", { exact: true })).toBeVisible();
  await expect(page.getByText(t("memberCount", { count: "1" }))).toBeVisible();
  await expect(page.getByText(SHARING_NOTE)).toBeVisible();

  // 参加の画面を再読み込みしても同じチームを確かめられ、参加するとチームの画面へ進む。
  await page.reload();
  await expect(page.getByText("朝練", { exact: true })).toBeVisible();
  await button(page, invitationText("join")).click();
  await expect(page).toHaveURL(TEAM_URL);
  await expect(teamHeading(page, "朝練")).toBeVisible();
  await expect(panelTeam(page, "朝練")).toBeVisible();
  await expect(button(page, t("invite"))).toHaveCount(0);

  // チーム設定を開き、両方の分類に管理者の操作がないことを確かめる。
  await openTeamSettings(page);
  await expect(memberRow(page, "佐藤")).toContainText(t("memberRole.member"));
  await expect(roleButton(page, "鈴木", "admin")).toHaveCount(0);
  await expect(menuButton(page, "鈴木")).toHaveCount(0);
  await teamSettingsCategory(page, "general").click();
  await expect(button(page, t("leaveTeam"))).toBeVisible();
  await expect(button(page, t("deleteTeam"))).toHaveCount(0);
  await expect(teamNameRow(page, "朝練")).toHaveCount(0);

  // ブラウザの戻るは、画面を移らずにチーム設定を閉じる。
  await page.goBack();
  await expect(teamSettings(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/teams/${teamId}$`));

  // ブラウザの戻るは、参加の画面でなく/teamsへ移る。
  await page.goBack();
  await expect(page).toHaveURL(/\/teams$/);

  // 左パネルの行からチームの画面へ入り直し、脱退を確認して確定する。
  await panelTeam(page, "朝練").click();
  await expect(page).toHaveURL(new RegExp(`/teams/${teamId}$`));
  await openTeamSettings(page, "general");
  await button(page, t("leaveTeam")).click();
  await confirm(page);
  await expect(page).toHaveURL(/\/teams$/);
  await expect(teamSettings(page)).toHaveCount(0);
  await expect(panelTeam(page, "朝練")).toHaveCount(0);

  // ブラウザの戻るは、抜けたチームの画面でなく、その前の/teamsへ移る。
  await page.goBack();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(teamHeading(page, JOIN_SCREEN_TITLE)).toBeVisible();
});

test("管理者がチーム名を変え、メンバーの権限を切り替え、外し、チームを削除すると、各結果が表示され、左パネルの行は新しい名前になってからなくなる", async ({
  page,
}) => {
  const admin = await createPreparedUser(page, "e2e-team-manage");
  const member = await createOtherUser("e2e-team-member");
  await nameUser(admin, "佐藤");
  await nameUser(member, "鈴木");
  const { teamId } = await createTeam(admin, "朝練", [member]);

  // チーム設定の「全般」の名前の行から項目の画面へ進み、ブラウザの戻るで「全般」へ戻る。
  await page.goto(`/teams/${teamId}`);
  await openTeamSettings(page, "general");
  await teamNameRow(page, "朝練").click();
  await expect(page).toHaveURL(/#team-settings\/general\/name$/);
  await page.goBack();
  await expect(teamNameRow(page, "朝練")).toBeVisible();

  // 開き直して保存すると、「全般」へ戻り、行が新しい名前になる。
  await teamNameRow(page, "朝練").click();
  await teamNameField(page).fill("夜練");
  await button(page, sharedText("nameSave")).click();
  await expect(teamNameRow(page, "夜練")).toBeVisible();
  await expect(page).toHaveURL(/#team-settings\/general$/);

  // 再読み込みすると同じ分類でチーム設定が開き、新しい名前が残る。閉じて見出しと左パネルを確かめる。
  await page.reload();
  await expect(teamNameRow(page, "夜練")).toBeVisible();
  await closeTeamSettings(page);
  await expect(page).toHaveURL(new RegExp(`/teams/${teamId}$`));
  await expect(teamHeading(page, "夜練")).toBeVisible();
  await expect(panelTeam(page, "夜練")).toBeVisible();
  await expect(panelTeam(page, "朝練")).toHaveCount(0);

  // メンバーを管理者にして、メンバーに戻す(確認のダイアログは出ず、チーム設定は開いたまま)。
  await openTeamSettings(page);
  await expectServerSuccess(page, "set_team_member_role", () =>
    chooseRole(page, "鈴木", "member", "admin"),
  );
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.admin"));
  await expectServerSuccess(page, "set_team_member_role", () =>
    chooseRole(page, "鈴木", "admin", "member"),
  );
  await expect(memberRow(page, "鈴木")).toContainText(t("memberRole.member"));
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(teamSettings(page)).toBeVisible();
  await closeTeamSettings(page);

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
  await openTeamSettings(page);
  await expect(page.getByText(t("memberCount", { count: "2" }))).toBeVisible();
  await expectServerSuccess(page, "remove_team_member", () =>
    removeMember(page, "鈴木"),
  );
  await expect(memberRow(page, "鈴木")).toHaveCount(0);
  await expect(page.getByText(t("memberCount", { count: "1" }))).toBeVisible();

  // チームを削除して、左パネルの行がなくなることを確かめる。
  await teamSettingsCategory(page, "general").click();
  await button(page, t("deleteTeam")).click();
  await confirm(page);
  await expect(page).toHaveURL(/\/teams$/);
  await expect(teamSettings(page)).toHaveCount(0);
  await expect(panelTeam(page, "夜練")).toHaveCount(0);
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
  await openTeamSettings(page);
  await roleButton(page, "鈴木", "member").click();
  await expect(
    page.getByRole("option", { name: t("memberRole.admin"), exact: true }),
  ).toBeVisible();

  // 選択を閉じる操作を挟まず、同じ行のメニューを押して「チームから除外」を選ぶと、行が消える。
  await menuButton(page, "鈴木").click();
  await page.getByRole("menuitem", { name: t("removeMember") }).click();
  await expect(memberRow(page, "鈴木")).toHaveCount(0);
  await expect(page.getByText(t("memberCount", { count: "1" }))).toBeVisible();
  await expect(teamSettings(page)).toBeVisible();
});

test("所属していないチームのURLを開くと戻る操作のない見つからない表示になり、左パネルの「チームに参加」を押すと「チームに参加」の画面が表示される", async ({
  page,
}) => {
  const admin = await createOtherUser("e2e-team-hidden");
  await nameUser(admin, "鈴木");
  const { teamId } = await createTeam(admin, "他のチーム");
  const outsider = await createPreparedUser(page, "e2e-team-outsider");
  await nameUser(outsider, "佐藤");

  // 所属していないチームのURLを開き、見つからない表示を確かめる。
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByText(t("notFound"))).toBeVisible();
  await expect(page.getByRole("link", { name: t("back") })).toHaveCount(0);

  // 左パネルの「チームに参加」から、参加と作成の画面へ移る。
  await panelJoin(page).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(teamHeading(page, JOIN_SCREEN_TITLE)).toBeVisible();
});

test("左パネルの見出し「チーム」を押すと画面を移らずに行と「チームに参加」が隠れ、再読み込みしても閉じたままで、もう一度押すと両方出る", async ({
  page,
}) => {
  const viewer = await createPreparedUser(page, "e2e-team-fold");
  await nameUser(viewer, "佐藤");
  await createTeam(viewer, "朝練");

  await page.goto("/rounds");
  await waitForHydration(page);
  await expect(panelTeam(page, "朝練")).toBeVisible();
  await expect(panelJoin(page)).toBeVisible();

  // 見出しを押して閉じる。画面は移らない。
  await panelHeading(page).click();
  await expect(panelHeading(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panelTeam(page, "朝練")).toHaveCount(0);
  await expect(panelJoin(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/rounds$/);

  // 再読み込みしても閉じたままである。
  await page.reload();
  await waitForHydration(page);
  await expect(panelHeading(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panelTeam(page, "朝練")).toHaveCount(0);
  await expect(panelJoin(page)).toHaveCount(0);

  // もう一度押すと、両方出る。
  await panelHeading(page).click();
  await expect(panelTeam(page, "朝練")).toBeVisible();
  await expect(panelJoin(page)).toBeVisible();
});

test.describe("JavaScriptが届く前の表示", () => {
  // Service Workerが保存したJavaScriptを返すと、配信を止められない。
  test.use({ serviceWorkers: "block" });

  test("左パネルの「チーム」を閉じた端末でチームの画面を開き直すと、JavaScriptが届く前から閉じていて待ちの線が見え、届いた後も閉じたまま内容が出て、見出しを押すと開く", async ({
    page,
  }) => {
    const viewer = await createPreparedUser(page, "e2e-team-fold-first");
    await nameUser(viewer, "佐藤");
    const { teamId } = await createTeam(viewer, "朝練");
    await page.goto("/rounds");
    await waitForHydration(page);
    await panelHeading(page).click();
    await expect(panelJoin(page)).toHaveCount(0);

    // JavaScriptの配信を止めて、チームの画面を開き直す。
    const errors = collectHydrationErrors(page);
    const scripts = Promise.withResolvers<void>();
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await scripts.promise;
      await route.continue();
    });
    await page.goto(`/teams/${teamId}`, { waitUntil: "commit" });
    await expect(
      panel(page).getByText("チーム", { exact: true }),
    ).toBeVisible();
    await expect(panelJoin(page)).toBeHidden();
    await expectMoveLine(page);

    // 配信を再開すると、閉じたままチームの内容が出る。
    scripts.resolve();
    await expect(teamHeading(page, "朝練")).toBeVisible();
    await expect(panelJoin(page)).toBeHidden();
    expect(errors, "ハイドレーションエラーがないこと").toEqual([]);

    // 見出しを押すと開く。
    await panelHeading(page).click();
    await expect(panelJoin(page)).toBeVisible();
  });
});

for (const { label, viewport } of [
  { label: "広い画面の縦の列", viewport: { width: 1280, height: 720 } },
  {
    label: "横向きのスマートフォンのドロワー",
    viewport: { width: 667, height: 375 },
  },
]) {
  test(`所属が画面の高さを超えても、${label}で、スクロールせずに「設定」と閉じる操作が画面の中にあり、「チームに参加」を押して移れる`, async ({
    page,
  }) => {
    const viewer = await createPreparedUser(page, "e2e-team-many");
    await nameUser(viewer, "佐藤");
    for (let index = 1; index <= 20; index += 1) {
      await createTeam(viewer, `チーム${String(index).padStart(2, "0")}`);
    }
    await page.setViewportSize(viewport);
    await page.goto("/rounds");
    await waitForHydration(page);
    if (viewport.width < 768) {
      await button(page, navigationText("leftPanelOpenMenu")).click();
    }
    await expect(panelTeam(page, "チーム20")).toBeAttached();

    await expect(
      panel(page).getByRole("link", {
        name: navigationText("leftPanelSettings"),
        exact: true,
      }),
    ).toBeInViewport({ ratio: 1 });
    await expect(
      panel(page).getByRole("button", {
        name: navigationText("leftPanelCloseMenu"),
        exact: true,
      }),
    ).toBeInViewport({ ratio: 1 });
    // 前提として、一覧は画面に収まらない。
    await expect(panelJoin(page)).not.toBeInViewport();

    await panelJoin(page).click();
    await expect(page).toHaveURL(/\/teams$/);
  });
}
