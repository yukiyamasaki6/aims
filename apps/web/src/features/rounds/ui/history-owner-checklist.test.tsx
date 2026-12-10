import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { type HistoryPeople, historyPeopleOf } from "../domain/history-people";
import { HistoryOwnerFields } from "./history-owner-checklist";

const roundsText = translatorFor("rounds");

const member = (id: string, name: string) => ({
  user_id: id,
  users: { name },
});

// あおきは2つのチームに所属する。メンバーは名前の順と違う並びで受ける。
const people: HistoryPeople = historyPeopleOf(
  [
    {
      id: "team-morning",
      name: "朝練",
      team_members: [
        member("self", "わたなべ"),
        member("ueda", "うえだ"),
        member("aoki", "あおき"),
      ],
    },
    {
      id: "team-night",
      name: "夜練",
      team_members: [member("self", "わたなべ"), member("kato", "かとう")],
    },
  ],
  "self",
);

// 選択の状態を持つ親。確定ボタンは無く、チェックを押すたびに選択へ反映する。
function Harness({
  value = people,
  initial = { teamId: null as string | null, ownerIds: [] as string[] },
  error = false,
}: {
  value?: HistoryPeople | null;
  initial?: { teamId: string | null; ownerIds: string[] };
  error?: boolean;
}) {
  const [selection, setSelection] = useState(initial);
  return (
    <HistoryOwnerFields
      people={value}
      teamId={selection.teamId}
      ownerIds={selection.ownerIds}
      error={error}
      onChange={setSelection}
    />
  );
}

function renderFields(props: Parameters<typeof Harness>[0] = {}) {
  render(<Harness {...props} />, { wrapper: IntlTestProvider });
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
  it("選択肢を取得し終え、所属するチームがあれば、「チーム」欄と「ユーザー」欄を出し、「チーム」欄の選択肢は指定なしと所属するチームの名前の昇順にする", async () => {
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

  it("チームが指定なしのときは、「ユーザー」欄に自分のユーザー名を出し、操作できない", () => {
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
    expect(userField()).toHaveTextContent(
      roundsText("historyFilterOwnersCount", { count: "0" }),
    );
  });

  it("チームを替えると利用者は替えた先のメンバー全員になり、指定なしに戻すと空になる", async () => {
    // Given
    const user = renderFields({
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

  it("利用者が0人のエラーを渡すと、「ユーザー」欄にエラーの文言を出す", () => {
    // Given

    // When
    renderFields({
      initial: { teamId: "team-morning", ownerIds: [] },
      error: true,
    });

    // Then
    expect(
      screen.getByText(roundsText("historyFilterOwnersError")),
    ).toBeInTheDocument();
  });

  it.each([
    ["選択肢を取得していない", null],
    ["所属するチームが無い", { ...people, teams: [] }],
  ])("%sときは、2つの欄を出さない", (_name, value) => {
    // Given

    // When
    renderFields({ value });

    // Then
    expect(screen.queryByTestId("history-filter-owner-fields")).toBeNull();
    expect(screen.queryByTestId("history-filter-team")).toBeNull();
    expect(screen.queryByTestId("history-filter-owners")).toBeNull();
  });
});
