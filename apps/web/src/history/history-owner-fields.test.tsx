import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ProfileProvider } from "@/profile";
import { createProfileRig } from "@/profile/profile-test-helpers";
import type { PeopleTeam } from "@/teams";
import { HistoryOwnerFields } from "./history-owner-fields";

const roundsText = translatorFor("rounds");

// あおきは2つのチームに所属する。チームは名前の順、メンバーは自分が先頭で名前の順に並ぶ(並べるのはチームの一覧)。
const teams: PeopleTeam[] = [
  {
    id: "team-morning",
    name: "朝練",
    members: [
      { id: "self", name: "わたなべ" },
      { id: "aoki", name: "あおき" },
      { id: "ueda", name: "うえだ" },
    ],
  },
  {
    id: "team-night",
    name: "夜練",
    members: [
      { id: "self", name: "わたなべ" },
      { id: "kato", name: "かとう" },
    ],
  },
];

// 選択の状態を持つ親。確定ボタンは無く、チェックを押すたびに選択へ反映する。
function Harness({
  value = teams,
  initial = { teamId: null as string | null, ownerIds: [] as string[] },
  error = false,
}: {
  value?: PeopleTeam[] | null;
  initial?: { teamId: string | null; ownerIds: string[] };
  error?: boolean;
}) {
  const [selection, setSelection] = useState(initial);
  return (
    <HistoryOwnerFields
      teams={value}
      teamId={selection.teamId}
      ownerIds={selection.ownerIds}
      error={error}
      onChange={setSelection}
    />
  );
}

// savedName: 端末に控えたユーザー名(未設定はnull、控えが無ければundefined)。
function renderFields(
  {
    savedName,
    ...props
  }: Parameters<typeof Harness>[0] & {
    savedName: string | null | undefined;
  } = {
    savedName: "わたなべ",
  },
) {
  const { profile } = createProfileRig(savedName, savedName);
  render(
    <ProfileProvider profile={profile}>
      <Harness {...props} />
    </ProfileProvider>,
    { wrapper: IntlTestProvider },
  );
  return userEvent.setup();
}

const teamField = () => screen.getByTestId("history-filter-team");
const userField = () => screen.getByTestId("history-filter-owners");

// 「チーム」欄を開き、名前の選択肢を選ぶ。
async function chooseTeam(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(teamField());
  await user.click(await screen.findByRole("option", { name }));
}

// 「ユーザー」欄を押し、チェックのポップオーバーが開くまで待つ(開くのは押した後の描画である)。
async function openOwners(user: ReturnType<typeof userEvent.setup>) {
  await user.click(userField());
  await screen.findByRole("dialog");
}

// 開いた「ユーザー」欄のチェックの、表示の順の名前と状態。
const states = () =>
  within(screen.getByRole("dialog"))
    .getAllByRole<HTMLInputElement>("checkbox")
    .map((box) => [box.closest("label")?.textContent, box.checked]);

describe("HistoryOwnerFields", () => {
  it("「チーム」欄と「ユーザー」欄を出し、「チーム」欄の選択肢は指定なしと所属するチームを受けた順に並べる", async () => {
    // Given
    const user = renderFields();

    // When
    await user.click(teamField());
    const options = await screen.findAllByRole("option");

    // Then
    expect(screen.getByTestId("history-filter-owner-fields")).toBeVisible();
    expect(userField()).toBeInTheDocument();
    expect(options.map((option) => option.textContent)).toEqual([
      roundsText("historyFilterNone"),
      "朝練",
      "夜練",
    ]);
  });

  it("チームが指定なしのときは、「ユーザー」欄に端末に控えた自分のユーザー名を出し、操作できない", () => {
    // Given

    // When
    renderFields();

    // Then
    expect(userField()).toBeDisabled();
    expect(userField()).toHaveTextContent("わたなべ");
  });

  it("チームを選ぶと、そのチームのメンバー全員を選び、「ユーザー」欄は「全員」になる。押すと先頭の「全員」とメンバー(自分が先頭)のチェックが開き、全員が入になる", async () => {
    // Given
    const user = renderFields();

    // When
    await chooseTeam(user, "朝練");
    await openOwners(user);

    // Then
    expect(userField()).toHaveTextContent(roundsText("historyFilterOwnersAll"));
    expect(states()).toEqual([
      [roundsText("historyFilterOwnersAll"), true],
      ["わたなべ", true],
      ["あおき", true],
      ["うえだ", true],
    ]);
  });

  it("「全員」を押すと、全員が選ばれていれば全員を外し、そうでなければ全員を選ぶ", async () => {
    // Given
    const user = renderFields();
    await chooseTeam(user, "朝練");
    await openOwners(user);
    const all = screen.getByRole("checkbox", {
      name: roundsText("historyFilterOwnersAll"),
    });

    // When
    await user.click(all);
    const cleared = states().map(([, checked]) => checked);
    await user.click(screen.getByRole("checkbox", { name: "うえだ" }));
    const partial = states().map(([, checked]) => checked);
    await user.click(all);
    const filled = states().map(([, checked]) => checked);

    // Then
    expect(cleared).toEqual([false, false, false, false]);
    expect(partial).toEqual([false, false, false, true]);
    expect(filled).toEqual([true, true, true, true]);
  });

  it("メンバー1人のチェックを外すと、その人だけが外れ、「ユーザー」欄は「N人選択中」になる。0人にもできる", async () => {
    // Given
    const user = renderFields();
    await chooseTeam(user, "朝練");
    await openOwners(user);

    // When
    await user.click(screen.getByRole("checkbox", { name: "あおき" }));
    const afterOne = userField().textContent;
    const checked = states();
    await user.click(screen.getByRole("checkbox", { name: "あおき" }));
    const restored = states().map(([, on]) => on);
    await user.click(screen.getByRole("checkbox", { name: "あおき" }));
    await user.click(screen.getByRole("checkbox", { name: "わたなべ" }));
    await user.click(screen.getByRole("checkbox", { name: "うえだ" }));

    // Then
    expect(afterOne).toBe(
      roundsText("historyFilterOwnersCount", { count: "2" }),
    );
    expect(checked).toEqual([
      [roundsText("historyFilterOwnersAll"), false],
      ["わたなべ", true],
      ["あおき", false],
      ["うえだ", true],
    ]);
    expect(restored).toEqual([true, true, true, true]);
    expect(userField()).toHaveTextContent(
      roundsText("historyFilterOwnersCount", { count: "0" }),
    );
  });

  it("チームを替えると利用者は替えた先のメンバー全員になり、指定なしに戻すと空になる", async () => {
    // Given
    const user = renderFields({
      savedName: "わたなべ",
      initial: { teamId: "team-morning", ownerIds: ["self"] },
    });

    // When
    await chooseTeam(user, "夜練");
    await openOwners(user);
    const night = states();
    await user.keyboard("{Escape}");
    await chooseTeam(user, roundsText("historyFilterNone"));

    // Then
    expect(night).toEqual([
      [roundsText("historyFilterOwnersAll"), true],
      ["わたなべ", true],
      ["かとう", true],
    ]);
    expect(userField()).toBeDisabled();
    expect(userField()).toHaveTextContent("わたなべ");
  });

  it("一覧がまだ無くても、チームの条件があれば、「チーム」欄は空で選択肢を「指定なし」だけにし、「ユーザー」欄は人数を出して操作できない", async () => {
    // Given
    const user = renderFields({
      savedName: "わたなべ",
      value: null,
      initial: { teamId: "team-morning", ownerIds: ["self", "aoki"] },
    });

    // When
    const shownTeam = teamField().textContent;
    await user.click(teamField());
    const options = await screen.findAllByRole("option");

    // Then
    expect(shownTeam).toBe("");
    expect(options.map((option) => option.textContent)).toEqual([
      roundsText("historyFilterNone"),
    ]);
    expect(userField()).toHaveTextContent(
      roundsText("historyFilterOwnersCount", { count: "2" }),
    );
    expect(userField()).toBeDisabled();
  });

  it("所属するチームが無ければ、「チーム」欄の選択肢を「指定なし」だけにし、「ユーザー」欄に控えた名前を出して操作できない", async () => {
    // Given
    const user = renderFields({ savedName: "わたなべ", value: [] });

    // When
    await user.click(teamField());
    const options = await screen.findAllByRole("option");

    // Then
    expect(options.map((option) => option.textContent)).toEqual([
      roundsText("historyFilterNone"),
    ]);
    expect(userField()).toHaveTextContent("わたなべ");
    expect(userField()).toBeDisabled();
  });

  it.each([
    ["ユーザー名が未設定", { savedName: null }],
    ["端末にユーザー名の控えが無い", { savedName: undefined }],
  ])("%sなら、「ユーザー」欄を「自分」にする", (_name, props) => {
    // Given

    // When
    renderFields(props);

    // Then
    expect(userField()).toHaveTextContent("自分");
    expect(userField()).toBeDisabled();
  });
});
