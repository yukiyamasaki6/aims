import { describe, expect, it } from "vitest";
import { firstById } from "./round-base";

describe("firstById", () => {
  it("同じIDは先の行を使う", () => {
    // Given
    const rows = [
      { id: "a", tag: "先" },
      { id: "b", tag: "別のID" },
      { id: "a", tag: "後" },
    ];

    // When
    const merged = firstById(rows);

    // Then
    expect(merged.map((row) => row.tag)).toEqual(["先", "別のID"]);
  });
});
