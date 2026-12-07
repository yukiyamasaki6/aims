import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import {
  getSharedEmail,
  SHARED_AUTH_STATE_PATH,
  SHARED_PASSWORD,
  waitForHydration,
} from "../helpers/auth";
import { addOwner } from "../helpers/local-db";
import { openOtherDevice } from "../helpers/other-device";
import { addRound, createPreparedUser } from "../helpers/round-fixtures";
import { createRound, signInAsTestUser } from "../helpers/rounds";
import {
  addScoredRound,
  collectRoundResponses,
  prepareTeammates,
} from "../helpers/team-rounds";

const roundsText = translatorFor("rounds");
const teamsText = translatorFor("teams");

test.use({ storageState: { cookies: [], origins: [] } });

type HeldRound = {
  id: string;
  owners: {
    user_id: string;
    shooter_number: number | null;
    users: { name: string | null };
  }[];
};

// 応答のうち、指定したラウンドの所有者を、名前の順に並べる。
function ownersOf(rounds: HeldRound[], roundId: string, viewerId: string) {
  return rounds
    .find((round) => round.id === roundId)
    ?.owners.map((owner) => ({
      name: owner.users.name,
      shooterNumber: owner.shooter_number,
      isViewer: owner.user_id === viewerId,
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ja"));
}

test("共有中の入力中のラウンドをホームのカードから抜けると、一覧にとどまってカードが消え、再読み込み後も出ない", async ({
  page,
}) => {
  // 仲間の入力中のラウンドの所有者に自分を加え、自分だけのラウンドも用意する。所有者の追加はDBへ直接行う。
  const received = collectRoundResponses(page);
  const { viewer, mate } = await prepareTeammates(page);
  const shared = await addScoredRound(mate, "共有の入力中", false);
  const mine = await addScoredRound(viewer, "自分の入力中", false);
  const { supabase, userId } = await signInAsTestUser(
    viewer.email,
    viewer.password,
  );
  await supabase.auth.stopAutoRefresh();
  await addOwner({ roundId: shared.id, userId });

  // ホームを開くと、端末の保持の取得の応答は、共有中のラウンドの所有者の全員を番号と名前とともに返す。
  const held = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/rest/v1/rpc/owned_rounds"),
  );
  await page.goto("/rounds");
  await waitForHydration(page);
  expect(ownersOf(await (await held).json(), shared.id, userId)).toEqual([
    { name: "佐藤", shooterNumber: null, isViewer: true },
    { name: "鈴木", shooterNumber: 1, isViewer: false },
  ]);

  // 共有中のラウンドのカードのメニューを開くと、削除が無く「ラウンドから抜ける」がある。
  const sharedCard = page
    .getByRole("listitem")
    .filter({ hasText: shared.name });
  await sharedCard.getByTestId("round-menu-trigger").click();
  await expect(page.getByTestId("round-leave")).toBeVisible();
  await expect(page.getByTestId("round-delete")).toHaveCount(0);
  await page.getByTestId("round-leave").click();

  // 確認すると、ホームにとどまってカードが消える。
  const left = page.waitForResponse("**/rest/v1/rpc/leave_round");
  await page
    .getByRole("button", {
      name: roundsText("membersLeaveSubmit"),
      exact: true,
    })
    .click();
  expect((await left).ok()).toBe(true);
  // 開いている確認のダイアログは背後を支援技術から隠すため、役割でなく文字で数える。
  await expect(page.getByText(shared.name)).toHaveCount(0);
  await expect(page).toHaveURL(/\/rounds$/);
  await expect(page.getByText(mine.name)).toBeVisible();

  // 再読み込みして取り直した後も、抜けたラウンドは出ない。
  received.length = 0;
  await page.reload();
  await waitForHydration(page);
  await expect
    .poll(() => received.some((body) => body.includes(mine.id)))
    .toBe(true);
  await expect(page.getByText(mine.name)).toBeVisible();
  await expect(page.getByText(shared.name)).toHaveCount(0);
});

test("チームに所属しない所有者が、射手を登録の「追加」で開いたラウンド共有の「チームに参加」を押すと、チームの追加の画面が表示される", async ({
  page,
}) => {
  const owner = await createPreparedUser(page, "e2e-shooters-no-team");
  const roundId = await addRound(owner, "チーム未参加", "2026-08-24");
  await page.goto(`/rounds/${roundId}`);
  await waitForHydration(page);

  // 共有のボタンから「追加」を押し、ラウンド共有を開く。
  await page.getByTestId("round-share-trigger").click();
  await page.getByTestId("round-members-add").click();
  await expect(page.getByText(roundsText("membersNoTeam"))).toBeVisible();

  // 「チームに参加」を押すと、チームの追加の画面が表示される。
  await page.getByRole("link", { name: roundsText("membersJoinTeam") }).click();
  await expect(page).toHaveURL(/\/teams\/new$/);
  await expect(
    page.getByRole("heading", { level: 1, name: teamsText("addTeam") }),
  ).toBeVisible();
});

test.describe("共有の利用者のラウンド", () => {
  test.use({ storageState: SHARED_AUTH_STATE_PATH });

  let roundId: string;

  test.beforeEach(async () => {
    roundId = await createRound({
      email: getSharedEmail(),
      password: SHARED_PASSWORD,
      name: "同期テスト",
      roundDate: "2026-08-24",
      format: "outdoor",
      bowType: "recurve",
      distances: [{ distance: 18, totalEnds: 12, arrowsPerEnd: 3 }],
    });
  });

  test("唯一の所有者がラウンドから抜ける公開APIは、コード23514で拒否し、所有者は残る", async () => {
    const { supabase, userId } = await openOtherDevice(
      getSharedEmail(),
      SHARED_PASSWORD,
    );

    const left = await supabase.rpc("leave_round", { p_round_id: roundId });

    expect(left.error?.code).toBe("23514");
    const { data, error } = await supabase
      .from("round_owners")
      .select("user_id")
      .eq("round_id", roundId);
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: userId }]);
  });
});
