import { describe, expect, it } from "vitest";
import { ownersWithNumber, type RoundOwner } from ".";
import { ownerOfShooterNumber } from "./shooters";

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

describe("ownerOfShooterNumber", () => {
  it("番号を持つ所有者がいればその所有者を表し、いなければ番号だけの射手を表す", () => {
    // Given

    // When
    const held = ownerOfShooterNumber(owners, 2);
    const free = ownerOfShooterNumber(owners, 3);

    // Then
    expect(held?.user_id).toBe("user-2");
    expect(free).toBeUndefined();
  });

  it("番号の持ち主が変わると、同じ番号が新しい持ち主を表す(矢の番号は変えない)", () => {
    // Given
    const next = ownersWithNumber(owners, "user-3", 1);

    // When
    const owner = ownerOfShooterNumber(next, 1);

    // Then
    expect(owner?.user_id).toBe("user-3");
  });
});
