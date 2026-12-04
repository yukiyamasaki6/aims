import { describe, expect, it } from "vitest";
import type { RoundOwner } from "./scorecard-types";
import { numberChangeOfDrop, ownersWithNumber } from "./shooter-numbers";

// 番号1と2は持ち主があり、鈴木は番号を持たない。番号3と4は空きである。
const owners: RoundOwner[] = [
  { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
  { user_id: "user-2", shooter_number: 2, name: "佐藤" },
  { user_id: "user-3", shooter_number: null, name: "鈴木" },
];

describe("numberChangeOfDrop", () => {
  it.each([
    ["「共有中」の列のタグを空きの行に", "column", "user-3", 3, 3],
    ["射手の表のタグを別の所有者の行に", "slot", "user-1", 2, 2],
    ["射手の表のタグを「共有中」の列に", "slot", "user-1", null, null],
  ] as const)(
    "%s置くと、その所有者の番号を置き先の番号にする",
    (_name, kind, userId, to, shooterNumber) => {
      // Given

      // When
      const change = numberChangeOfDrop(owners, { kind, userId }, to);

      // Then
      expect(change).toEqual({ userId, shooterNumber });
    },
  );

  it.each([
    ["持っている番号の行に置く", "column", "user-2", 2],
    ["「共有中」の列のタグをその列に置く", "column", "user-1", null],
    ["所有者でない利用者のタグを置く", "slot", "user-left", 3],
  ] as const)("%sと、番号を変えない", (_name, kind, userId, to) => {
    // Given

    // When
    const change = numberChangeOfDrop(owners, { kind, userId }, to);

    // Then
    expect(change).toBeNull();
  });
});

describe("ownersWithNumber", () => {
  it("ほかの所有者が持つ番号を指定すると、対象がその番号になり、前の所有者は番号なしになる", () => {
    // Given

    // When
    const next = ownersWithNumber(owners, "user-3", 2);

    // Then
    expect(next.map((o) => [o.user_id, o.shooter_number])).toEqual([
      ["user-1", 1],
      ["user-2", null],
      ["user-3", 2],
    ]);
  });

  it("nullを指定すると、対象だけが番号なしになる", () => {
    // Given

    // When
    const next = ownersWithNumber(owners, "user-2", null);

    // Then
    expect(next.map((o) => [o.user_id, o.shooter_number])).toEqual([
      ["user-1", 1],
      ["user-2", null],
      ["user-3", null],
    ]);
  });
});
