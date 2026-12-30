import { describe, expect, it } from "vitest";
import { isValueBelow, trendRange } from "./trend-scale";

describe("trendRange", () => {
  it.each([
    ["差が下限より大きければ、値の最小から最大", [18, null, 30], 12, 18, 30],
    ["差が下限より小さければ、値の中央に下限の幅", [27, 29], 12, 22, 34],
    ["値が1つなら、その値の中央に下限の幅", [null, 9], 2, 8, 10],
  ])("%sを範囲にする", (_label, values, minSpan, low, high) => {
    // Given

    // When
    const range = trendRange(values, minSpan);

    // Then
    expect(range).toEqual({ low, high });
  });

  it("値が無ければ、範囲は無い", () => {
    // Given

    // When
    const range = trendRange([null, null], 2);

    // Then
    expect(range).toBeNull();
  });
});

describe("isValueBelow", () => {
  it.each([
    ["前後より低い点", [9, 5, 8], 1, true],
    ["前後の片方より高い点", [9, 8, 5], 1, false],
    ["前後と同じ値の点", [8, 8, 8], 1, false],
    ["次より低い最初の点", [5, 9], 0, true],
    ["前より低い最後の点", [9, 5], 1, true],
    ["切れ目の手前で、前より低い点", [9, 5, null, 1], 1, true],
    ["線がつながらない点", [null, 5, null], 1, false],
    ["点の無いエンド", [9, null, 9], 1, false],
  ])("%sは、線と重ならない側に値を置く", (_label, values, index, below) => {
    // Given

    // When
    const result = isValueBelow(values, index);

    // Then
    expect(result).toBe(below);
  });
});
