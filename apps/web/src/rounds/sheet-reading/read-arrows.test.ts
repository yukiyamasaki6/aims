import { describe, expect, it } from "vitest";
import { BLANK_CLASS, distancesOf, SCORE_LABELS } from "./read-arrows";

// 144枠(2区画×12エンド×6射)を、矢なしで埋め、指定した枠だけ点数にする。
function classesWith(
  filled: { block: number; end: number; shot: number; label: string }[],
) {
  const classes = new Array<number>(144).fill(BLANK_CLASS);
  for (const { block, end, shot, label } of filled) {
    classes[block * 72 + (end - 1) * 6 + (shot - 1)] = (
      SCORE_LABELS as readonly string[]
    ).indexOf(label);
  }
  return classes;
}

describe("distancesOf", () => {
  it("矢が1本も読めなければ、ラウンドにしない", () => {
    // Given
    const classes = classesWith([]);

    // When
    const round = distancesOf(classes);

    // Then
    expect(round).toBeNull();
  });

  it("矢のある区画ごとに距離を作り、矢のない区画は距離にしない", () => {
    // Given
    const classes = classesWith([{ block: 1, end: 1, shot: 1, label: "9" }]);

    // When
    const round = distancesOf(classes);

    // Then
    expect(round).toHaveLength(1);
    expect(round?.[0].arrows).toEqual([
      { endNumber: 1, shotNumber: 1, scoreStr: "9" },
    ]);
  });

  it("総エンド数は、矢のある最後のエンドの番号にする", () => {
    // Given
    const classes = classesWith([
      { block: 0, end: 1, shot: 1, label: "10" },
      { block: 0, end: 6, shot: 2, label: "X" },
    ]);

    // When
    const round = distancesOf(classes);

    // Then
    expect(round?.[0].totalEnds).toBe(6);
  });

  it("射数/エンドは、4射目以降に矢があれば6、なければ3にする", () => {
    // Given
    const threeShots = classesWith([{ block: 0, end: 1, shot: 3, label: "5" }]);
    const sixShots = classesWith([{ block: 0, end: 2, shot: 4, label: "5" }]);

    // When
    const three = distancesOf(threeShots);
    const six = distancesOf(sixShots);

    // Then
    expect(three?.[0].arrowsPerEnd).toBe(3);
    expect(six?.[0].arrowsPerEnd).toBe(6);
  });

  it("点数のクラスを、X・10〜1・Mの文字列にし、矢なしは記録しない", () => {
    // Given
    const classes = classesWith([
      { block: 0, end: 1, shot: 1, label: "X" },
      { block: 0, end: 1, shot: 2, label: "M" },
      { block: 0, end: 1, shot: 3, label: "1" },
    ]);

    // When
    const round = distancesOf(classes);

    // Then
    expect(round?.[0].arrows.map((a) => a.scoreStr)).toEqual(["X", "M", "1"]);
  });
});
