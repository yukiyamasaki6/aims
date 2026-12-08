import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { HistoryPeople } from "../domain/history-people";
import {
  DEFAULT_HISTORY_CONDITION,
  DEFAULT_HISTORY_INPUT,
  type HistoryCondition,
  type HistoryDistanceRow,
} from "../domain/history-view-state";
import { HistoryFilterTags } from "./history-filter-tags";

const roundsText = translatorFor("rounds");

const TEAM_ID = "b2000000-0000-0000-0000-0000000000c1";
const SELF_ID = "b2000000-0000-0000-0000-00000000000a";

const people: HistoryPeople = {
  selfId: SELF_ID,
  selfName: "わたなべ",
  teams: [
    {
      id: TEAM_ID,
      name: "朝練",
      members: [{ id: SELF_ID, name: "わたなべ" }],
    },
  ],
};

function row(distance: number): HistoryDistanceRow {
  return { distance, arrowsPerEnd: null, targetFaceId: null };
}

function renderTags(
  change: Partial<HistoryCondition>,
  loadedPeople: HistoryPeople | null = people,
) {
  return render(
    <HistoryFilterTags
      input={DEFAULT_HISTORY_INPUT}
      condition={{ ...DEFAULT_HISTORY_CONDITION, ...change }}
      people={loadedPeople}
      applyInput={vi.fn()}
    />,
    { wrapper: IntlTestProvider },
  );
}

// 表示の文字があり、タグごとに名前が「条件を外す」の「×」を持ち、タグがその文字の順に並ぶことを確かめる。
function expectTags(tags: string[]) {
  for (const tag of tags) {
    expect(screen.getByText(tag)).toBeVisible();
  }
  const removes = screen.getAllByRole("button");
  for (const remove of removes) {
    expect(remove).toHaveAccessibleName(roundsText("historyTagRemove"));
  }
  expect(removes.map((remove) => remove.parentElement?.textContent)).toEqual(
    tags,
  );
}

describe("HistoryFilterTags", () => {
  it("距離単位の全ての条件の文字を、決まった順で出す", () => {
    // Given

    // When
    renderTags({
      unit: "distance",
      teamId: TEAM_ID,
      ownerIds: [SELF_ID],
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
      dateDirection: "asc",
      scoreMin: 300,
      scoreMax: 350,
      scoreDirection: "desc",
      format: "outdoor",
      bowType: "recurve",
      distanceRow: row(50),
    });

    // Then
    expectTags([
      roundsText("historyTagUnit"),
      "朝練",
      "2026/01/01~12/31",
      roundsText("historyDateDirection.asc"),
      "300点~350点",
      roundsText("historyScoreDirection.desc"),
      roundsText("formatOption.outdoor"),
      roundsText("bowTypeOption.recurve"),
      roundsText("historyFilterDistanceGroup"),
    ]);
  });

  it("同じ日の期間は日付1つの文字にし、得点の低い順とラウンド構成の文字を出して、距離の内容は出さない", () => {
    // Given

    // When
    renderTags({
      dateFrom: "2026-01-01",
      dateTo: "2026-01-01",
      scoreDirection: "asc",
      distances: [row(50), row(30)],
    });

    // Then
    expectTags([
      "2026/01/01",
      roundsText("historyScoreDirection.asc"),
      roundsText("historyFilterDistances"),
    ]);
    expect(screen.queryByText(/50m|30m/)).toBeNull();
  });

  it.each([
    ["0点~", 0, null],
    ["~600点", null, 600],
  ])("片側だけの得点の範囲の文字は「%s」にする", (tag, scoreMin, scoreMax) => {
    // Given

    // When
    renderTags({ scoreMin, scoreMax });

    // Then
    expectTags([tag]);
  });

  it("チーム名が分からない間は、チームのタグを「チーム」にする", () => {
    // Given

    // When
    renderTags({ teamId: TEAM_ID, ownerIds: [SELF_ID] }, null);

    // Then
    expectTags([roundsText("historyFilterTeam")]);
  });

  it("既定の条件では、タグも表示領域も出さない", () => {
    // Given

    // When
    const { container } = renderTags({});

    // Then
    expect(container).toBeEmptyDOMElement();
  });
});
