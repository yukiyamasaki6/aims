import { describe, expect, it } from "vitest";
import { TEAM_INVITE_PERIODS } from "./invite-periods";

describe("チームの招待コードの有効期間", () => {
  it("選択肢は1時間・24時間・7日間・30日間に加えて無期限で、nullは無期限だけである", () => {
    // Given

    // When
    const options = TEAM_INVITE_PERIODS.options;

    // Then
    expect(options.map((o) => o.seconds)).toEqual([
      3600,
      86_400,
      604_800,
      2_592_000,
      null,
    ]);
    expect(options.filter((o) => o.seconds === null)).toEqual([
      { id: "unlimited", seconds: null },
    ]);
  });

  it("開くときの選択は7日間で、選択肢の中にある", () => {
    // Given

    // When
    const initial = TEAM_INVITE_PERIODS.options.find(
      (o) => o.id === TEAM_INVITE_PERIODS.initialId,
    );

    // Then
    expect(initial).toEqual({ id: "week", seconds: 604_800 });
  });
});
