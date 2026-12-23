import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { People } from "@/teams";
import { HistoryFilterTags } from "./history-filter-tags";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryDistanceRow,
  type HistoryInput,
} from "./input";

const roundsText = translatorFor("rounds");

const TEAM_ID = "b2000000-0000-0000-0000-0000000000c1";
const SELF_ID = "b2000000-0000-0000-0000-00000000000a";

const people: People = {
  selfId: SELF_ID,
  teams: [
    {
      id: TEAM_ID,
      name: "朝練",
      members: [{ id: SELF_ID, name: "わたなべ" }],
    },
  ],
};

function row(distance: number): HistoryDistanceRow {
  return { distance, targetFaceId: null };
}

function renderTags(
  change: Partial<HistoryInput>,
  loadedPeople: People | null = people,
) {
  return render(
    <HistoryFilterTags
      input={{ ...DEFAULT_HISTORY_INPUT, ...change }}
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
      scoreDirection: "desc",
      category: "match",
      format: "outdoor",
      bowType: "recurve",
      weather: "light_rain",
      wind: "weak",
      distances: [row(30)],
      distanceRow: row(50),
    });

    // Then
    expectTags([
      roundsText("historyTagUnit"),
      roundsText("historyDateDirection.asc"),
      roundsText("historyScoreDirection.desc"),
      "朝練",
      "2026-01-01~2026-12-31",
      roundsText("formatOption.outdoor"),
      roundsText("bowTypeOption.recurve"),
      roundsText("categoryOption.match"),
      roundsText("weatherOption.light_rain"),
      roundsText("windOption.weak"),
      roundsText("historyFilterDistanceGroup"),
    ]);
  });

  it("ラウンド単位では、片側だけの期間をそのまま出し、ラウンド構成の文字を出し、距離の指定は出さない", () => {
    // Given

    // When
    renderTags({
      dateFrom: "2026-01-01",
      scoreDirection: "asc",
      distances: [row(50), row(30)],
      distanceRow: row(70),
    });

    // Then
    expectTags([
      roundsText("historyScoreDirection.asc"),
      "2026-01-01~",
      roundsText("historyFilterDistances"),
    ]);
  });

  it("チーム名が分からない間は、チームのタグを「チーム」にする", () => {
    // Given

    // When
    renderTags({ teamId: TEAM_ID, ownerIds: [SELF_ID] }, null);

    // Then
    expectTags([roundsText("historyFilterTeam")]);
  });

  // 全ての条件が既定でない入力の、上から並ぶ順のタグ。単位が距離なら単位と距離の指定、ラウンドならラウンド構成を持つ。
  // タグは文字で指す(並びの変更の影響を受けない)。
  it.each([
    ["表示単位", roundsText("historyTagUnit"), { unit: "round" }],
    ["チーム", "朝練", { teamId: null, ownerIds: [] }],
    ["期間", "2026-01-01~2026-12-31", { dateFrom: null, dateTo: null }],
    ["区分", roundsText("categoryOption.match"), { category: null }],
    ["天気", roundsText("weatherOption.light_rain"), { weather: null }],
    ["風", roundsText("windOption.weak"), { wind: null }],
  ] as const)(
    "距離単位で、%sのタグの「×」を押すと、その種類の条件だけを既定に戻した入力値を渡す",
    (_, label, reset) => {
      // Given
      const input: HistoryInput = {
        ...DEFAULT_HISTORY_INPUT,
        unit: "distance",
        teamId: TEAM_ID,
        ownerIds: [SELF_ID],
        dateFrom: "2026-01-01",
        dateTo: "2026-12-31",
        dateDirection: "asc",
        scoreDirection: "desc",
        category: "match",
        format: "outdoor",
        bowType: "recurve",
        weather: "light_rain",
        wind: "weak",
        distances: [row(30)],
        distanceRow: row(50),
      };
      const applyInput = vi.fn();
      render(
        <HistoryFilterTags
          input={input}
          people={people}
          applyInput={applyInput}
        />,
        { wrapper: IntlTestProvider },
      );

      // When
      const remove = screen
        .getAllByRole("button")
        .find((button) => button.parentElement?.textContent === label);
      if (!remove) throw new Error(`タグ「${label}」が無い`);
      fireEvent.click(remove);

      // Then
      expect(applyInput).toHaveBeenCalledExactlyOnceWith({
        ...input,
        ...reset,
      });
    },
  );

  it("既定の条件では、タグも表示領域も出さない", () => {
    // Given

    // When
    const { container } = renderTags({});

    // Then
    expect(container).toBeEmptyDOMElement();
  });
});
