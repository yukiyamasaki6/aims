import { describe, expect, it } from "vitest";
import { ROUND_INVITE_PERIODS } from "./invite-periods";

describe("ラウンドの招待コードの有効期間", () => {
  it("選択肢は1時間・24時間・7日間・30日間の秒数で、無期限(null)を含まない", () => {
    // Given

    // When
    const seconds = ROUND_INVITE_PERIODS.options.map((o) => o.seconds);

    // Then
    expect(seconds).toEqual([3600, 86_400, 604_800, 2_592_000]);
    expect(seconds.every((s) => Number.isInteger(s) && (s as number) > 0)).toBe(
      true,
    );
  });

  it("開くときの選択は24時間で、選択肢の中にある", () => {
    // Given

    // When
    const initial = ROUND_INVITE_PERIODS.options.find(
      (o) => o.id === ROUND_INVITE_PERIODS.initialId,
    );

    // Then
    expect(initial).toEqual({ id: "day", seconds: 86_400 });
  });
});
