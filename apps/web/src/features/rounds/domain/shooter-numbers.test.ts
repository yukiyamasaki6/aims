import { describe, expect, it } from "vitest";
import type { RoundOwner } from "./scorecard-types";
import { ownersWithNumber } from "./shooter-numbers";

// 番号1と2は持ち主があり、鈴木は番号を持たない。番号3と4は空きである。
const owners: RoundOwner[] = [
  { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
  { user_id: "user-2", shooter_number: 2, name: "佐藤" },
  { user_id: "user-3", shooter_number: null, name: "鈴木" },
];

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
