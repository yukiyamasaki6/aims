import { describe, expect, it } from "vitest";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
  historyDistanceDraftOf,
  historyDistanceRowOf,
  historyInputErrorsOf,
  NO_HISTORY_INPUT_ERRORS,
} from "./history-view-state";

const TEAM_ID = "b2000000-0000-0000-0000-0000000000c1";
const OWNER_ID = "b2000000-0000-0000-0000-00000000000a";

function input(overrides: Partial<HistoryInput>): HistoryInput {
  return { ...DEFAULT_HISTORY_INPUT, ...overrides };
}

describe("historyInputErrorsOf", () => {
  it("既定の条件にはエラーが無い", () => {
    expect(historyInputErrorsOf(DEFAULT_HISTORY_INPUT)).toEqual(
      NO_HISTORY_INPUT_ERRORS,
    );
  });

  it("開始日が終了日より後なら、期間の順のエラーにする", () => {
    expect(
      historyInputErrorsOf(
        input({ dateFrom: "2026-02-01", dateTo: "2026-01-31" }),
      ),
    ).toEqual({ dateOrder: true, ownersEmpty: false });
  });

  it("開始日と終了日が同じ日、片側だけの指定は正しい", () => {
    for (const [dateFrom, dateTo] of [
      ["2026-01-31", "2026-01-31"],
      ["2026-01-31", null],
      [null, "2026-01-31"],
    ] as const) {
      expect(historyInputErrorsOf(input({ dateFrom, dateTo })).dateOrder).toBe(
        false,
      );
    }
  });

  it("チームを選んで利用者が0人なら、利用者のエラーにする", () => {
    expect(
      historyInputErrorsOf(input({ teamId: TEAM_ID, ownerIds: [] })),
    ).toEqual({ dateOrder: false, ownersEmpty: true });
  });

  it("チームを選んで利用者が1人以上なら、利用者のエラーにしない", () => {
    expect(
      historyInputErrorsOf(input({ teamId: TEAM_ID, ownerIds: [OWNER_ID] }))
        .ownersEmpty,
    ).toBe(false);
  });

  it("期間の順と利用者のエラーは同時に返す", () => {
    expect(
      historyInputErrorsOf(
        input({
          dateFrom: "2026-02-01",
          dateTo: "2026-01-31",
          teamId: TEAM_ID,
        }),
      ),
    ).toEqual({ dateOrder: true, ownersEmpty: true });
  });
});

describe("historyDistanceDraftOf", () => {
  it("指定なしの行は、空の距離と指定なしの的の下書きにする", () => {
    expect(historyDistanceDraftOf(null)).toEqual({
      distance: "",
      targetFaceId: null,
    });
  });

  it("確定した行は、距離を文字にした下書きにする", () => {
    expect(historyDistanceDraftOf({ distance: 70, targetFaceId: "f" })).toEqual(
      { distance: "70", targetFaceId: "f" },
    );
  });
});

describe("historyDistanceRowOf", () => {
  it("1〜100の整数の距離は、整数にした行を返す(前後の空白は除く)", () => {
    expect(
      historyDistanceRowOf({ distance: " 1 ", targetFaceId: null }),
    ).toEqual({ distance: 1, targetFaceId: null });
    expect(
      historyDistanceRowOf({ distance: "100", targetFaceId: "f" }),
    ).toEqual({ distance: 100, targetFaceId: "f" });
  });

  it("空、数字でない文字、範囲外はnullを返す", () => {
    for (const distance of ["", "  ", "1.5", "-1", "1e2", "abc", "0", "101"]) {
      expect(historyDistanceRowOf({ distance, targetFaceId: null })).toBeNull();
    }
  });
});
