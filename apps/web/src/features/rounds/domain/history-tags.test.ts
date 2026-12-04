import { describe, expect, it } from "vitest";
import {
  type HistoryTagKind,
  historyInputWithout,
  historyTagDatesOf,
  historyTagKindsOf,
} from "./history-tags";
import {
  DEFAULT_HISTORY_CONDITION,
  DEFAULT_HISTORY_INPUT,
  type HistoryCondition,
  type HistoryDistanceRow,
  type HistoryInput,
  type HistoryUnit,
  historyConditionOf,
} from "./history-view-state";

const TEAM_ID = "b2000000-0000-0000-0000-0000000000c1";
const OWNER_ID = "b2000000-0000-0000-0000-00000000000a";

function row(distance: number): HistoryDistanceRow {
  return { distance, arrowsPerEnd: null, targetFaceId: null };
}

// 両単位に共通の項目が全て既定でない条件。
const sharedChanges: Partial<HistoryCondition> = {
  teamId: TEAM_ID,
  ownerIds: [OWNER_ID],
  dateFrom: "2026-01-01",
  dateTo: "2026-12-31",
  dateDirection: "asc",
  scoreMin: 300,
  scoreMax: 350,
  scoreDirection: "desc",
  format: "outdoor",
  bowType: "recurve",
};

// 全ての項目が既定でない入力値。入力値は両単位の値を同時に保つ。
function filledInput(unit: HistoryUnit): HistoryInput {
  return {
    ...DEFAULT_HISTORY_INPUT,
    ...sharedChanges,
    unit,
    scoreMin: 600,
    scoreMax: 650,
    distanceScoreMin: 300,
    distanceScoreMax: 350,
    distances: [row(50), row(30)],
    distanceRow: row(50),
  };
}

describe("historyTagKindsOf", () => {
  it.each([
    ["なし", {}, []],
    ["単位", { unit: "distance" }, ["unit"]],
    ["日付の向き", { dateDirection: "asc" }, ["dateDirection"]],
    ["得点の向き", { scoreDirection: "desc" }, ["scoreDirection"]],
    ["種別", { format: "indoor" }, ["format"]],
    ["弓種", { bowType: "compound" }, ["bowType"]],
    ["絞り込む距離", { distanceRow: row(50) }, ["distanceRow"]],
    ["開始日だけ", { dateFrom: "2026-05-01" }, ["dates"]],
    ["終了日だけ", { dateTo: "2026-05-31" }, ["dates"]],
    ["最低点だけ(0)", { scoreMin: 0 }, ["scores"]],
    ["最高点だけ", { scoreMax: 600 }, ["scores"]],
    ["ラウンド構成", { distances: [row(50)] }, ["distances"]],
    ["チームの選択", { teamId: TEAM_ID, ownerIds: [OWNER_ID] }, ["owners"]],
  ] as [string, Partial<HistoryCondition>, HistoryTagKind[]][])(
    "既定と違う項目が%sなら、その種類だけを返す",
    (_name, change, expected) => {
      // Given

      // When
      const kinds = historyTagKindsOf({
        ...DEFAULT_HISTORY_CONDITION,
        ...change,
      });

      // Then
      expect(kinds).toEqual(expected);
    },
  );

  it("単位がラウンドの間の絞り込む距離は、導出に含まれないため、種類に数えない", () => {
    // Given

    // When
    const kinds = historyTagKindsOf(
      historyConditionOf({ ...DEFAULT_HISTORY_INPUT, distanceRow: row(50) }),
    );

    // Then
    expect(kinds).toEqual([]);
  });

  it.each([
    [
      "距離単位",
      { unit: "distance", distanceRow: row(50) },
      [
        "unit",
        "owners",
        "dates",
        "dateDirection",
        "scores",
        "scoreDirection",
        "format",
        "bowType",
        "distanceRow",
      ],
    ],
    [
      "ラウンド単位",
      { distances: [row(50), row(30)] },
      [
        "owners",
        "dates",
        "dateDirection",
        "scores",
        "scoreDirection",
        "format",
        "bowType",
        "distances",
      ],
    ],
  ] as [string, Partial<HistoryCondition>, HistoryTagKind[]][])(
    "%sの条件の種類を、決まった順で返す",
    (_name, change, expected) => {
      // Given

      // When
      const kinds = historyTagKindsOf({
        ...DEFAULT_HISTORY_CONDITION,
        ...sharedChanges,
        ...change,
      });

      // Then
      expect(kinds).toEqual(expected);
    },
  );
});

describe("historyTagDatesOf", () => {
  it.each([
    ["同じ日", "2026-01-01", "2026-01-01", { day: "2026/01/01" }],
    ["同じ年", "2026-01-01", "2026-12-31", { from: "2026/01/01", to: "12/31" }],
    [
      "違う年",
      "2025-12-31",
      "2026-01-01",
      { from: "2025/12/31", to: "2026/01/01" },
    ],
    ["開始日だけ", "2026-01-01", null, { from: "2026/01/01", to: "" }],
    ["終了日だけ", null, "2026-12-31", { from: "", to: "2026/12/31" }],
  ])("期間が%sのときの表し方を返す", (_name, dateFrom, dateTo, expected) => {
    // Given

    // When
    const dates = historyTagDatesOf({ dateFrom, dateTo });

    // Then
    expect(dates).toEqual(expected);
  });
});

describe("historyInputWithout", () => {
  it.each([
    ["unit", "distance", { unit: "round" }],
    ["owners", "round", { teamId: null, ownerIds: [] }],
    ["dates", "round", { dateFrom: null, dateTo: null }],
    ["scores", "round", { scoreMin: null, scoreMax: null }],
    ["scores", "distance", { distanceScoreMin: null, distanceScoreMax: null }],
    ["distances", "round", { distances: [] }],
  ] as [HistoryTagKind, HistoryUnit, Partial<HistoryInput>][])(
    "%sを外すと(単位は%s)、その項目だけを既定にした入力値を返し、渡した入力値は変えない",
    (kind, unit, reset) => {
      // Given
      const input = filledInput(unit);

      // When
      const result = historyInputWithout(input, kind);

      // Then
      expect(result).toEqual({ ...filledInput(unit), ...reset });
      expect(input).toEqual(filledInput(unit));
    },
  );
});
