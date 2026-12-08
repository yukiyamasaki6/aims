import { describe, expect, it } from "vitest";
import {
  type HistoryTagKind,
  historyInputWithout,
  historyTagKindsOf,
} from "./history-tags";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryDistanceRow,
  type HistoryInput,
  type HistoryUnit,
} from "./history-view-state";

const TEAM_ID = "b2000000-0000-0000-0000-0000000000c1";
const OWNER_ID = "b2000000-0000-0000-0000-00000000000a";

function row(distance: number): HistoryDistanceRow {
  return { distance, targetFaceId: null };
}

// 両単位に共通の項目が全て既定でない条件。
const sharedChanges: Partial<HistoryInput> = {
  teamId: TEAM_ID,
  ownerIds: [OWNER_ID],
  dateFrom: "2026-01-01",
  dateTo: "2026-12-31",
  dateDirection: "asc",
  scoreDirection: "desc",
  format: "outdoor",
  bowType: "recurve",
};

// 全ての項目が既定でない条件。条件は両単位の指定を同時に保つ。
function filledInput(unit: HistoryUnit): HistoryInput {
  return {
    ...DEFAULT_HISTORY_INPUT,
    ...sharedChanges,
    unit,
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
    [
      "距離単位の距離の指定",
      { unit: "distance", distanceRow: row(50) },
      ["unit", "distanceRow"],
    ],
    ["開始日だけ", { dateFrom: "2026-05-01" }, ["dates"]],
    ["終了日だけ", { dateTo: "2026-05-31" }, ["dates"]],
    ["ラウンド構成", { distances: [row(50)] }, ["distances"]],
    ["チームの選択", { teamId: TEAM_ID, ownerIds: [OWNER_ID] }, ["owners"]],
  ] as [string, Partial<HistoryInput>, HistoryTagKind[]][])(
    "既定と違う項目が%sなら、その種類だけを返す",
    (_name, change, expected) => {
      expect(
        historyTagKindsOf({ ...DEFAULT_HISTORY_INPUT, ...change }),
      ).toEqual(expected);
    },
  );

  it("表示していない単位の指定は、種類に数えない", () => {
    expect(
      historyTagKindsOf({ ...DEFAULT_HISTORY_INPUT, distanceRow: row(50) }),
    ).toEqual([]);
    expect(
      historyTagKindsOf({
        ...DEFAULT_HISTORY_INPUT,
        unit: "distance",
        distances: [row(50)],
      }),
    ).toEqual(["unit"]);
  });

  it.each([
    [
      "distance",
      [
        "unit",
        "owners",
        "dates",
        "dateDirection",
        "scoreDirection",
        "format",
        "bowType",
        "distanceRow",
      ],
    ],
    [
      "round",
      [
        "owners",
        "dates",
        "dateDirection",
        "scoreDirection",
        "format",
        "bowType",
        "distances",
      ],
    ],
  ] as [HistoryUnit, HistoryTagKind[]][])(
    "単位が%sの条件の種類を、決まった順で返す",
    (unit, expected) => {
      expect(historyTagKindsOf(filledInput(unit))).toEqual(expected);
    },
  );
});

describe("historyInputWithout", () => {
  it.each([
    ["unit", "distance", { unit: "round" }],
    ["owners", "round", { teamId: null, ownerIds: [] }],
    ["dates", "round", { dateFrom: null, dateTo: null }],
    ["scoreDirection", "round", { scoreDirection: null }],
    ["distances", "round", { distances: [] }],
    ["distanceRow", "distance", { distanceRow: null }],
  ] as [HistoryTagKind, HistoryUnit, Partial<HistoryInput>][])(
    "%sを外すと(単位は%s)、その項目だけを既定にした条件を返し、渡した条件は変えない",
    (kind, unit, reset) => {
      const input = filledInput(unit);

      const result = historyInputWithout(input, kind);

      expect(result).toEqual({ ...filledInput(unit), ...reset });
      expect(input).toEqual(filledInput(unit));
    },
  );
});
