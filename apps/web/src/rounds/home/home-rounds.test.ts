import { describe, expect, it } from "vitest";
import type { LocalRound } from "../ledger";
import { roundListItem } from "../parts/card-items-test-helpers";
import { homeRoundsOf } from "./home-rounds";

function round(id: string, roundDate: string): LocalRound {
  return roundListItem({ id, roundDate });
}

describe("homeRoundsOf", () => {
  it("端末の一覧の入力中のラウンドを、実施日の新しい順に返し、同じ日付は一覧の順を保つ", () => {
    // Given
    const inProgress = [
      round("old", "2026-11-01"),
      round("same-1", "2026-12-01"),
      round("new", "2026-12-10"),
      round("same-2", "2026-12-01"),
    ];

    // When
    const rounds = homeRoundsOf({ inProgress, deleted: new Set() });

    // Then
    expect(rounds?.map((r) => r.id)).toEqual([
      "new",
      "same-1",
      "same-2",
      "old",
    ]);
    expect(inProgress.map((r) => r.id)).toEqual([
      "old",
      "same-1",
      "new",
      "same-2",
    ]);
  });

  it("端末の一覧を読み込む前(null)は、何も出さない(null)", () => {
    // Given
    // When
    const rounds = homeRoundsOf(null);

    // Then
    expect(rounds).toBeNull();
  });
});
