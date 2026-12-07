import { describe, expect, it } from "vitest";
import { newestById } from "./round-base";

describe("newestById", () => {
  it("同じIDはrevisionの大きい行を使い、revisionが同じなら先の行を使う", () => {
    // Given
    const rows = [
      { id: "a", revision: 1, tag: "古い" },
      { id: "b", revision: 2, tag: "先" },
      { id: "a", revision: 3, tag: "新しい" },
      { id: "b", revision: 2, tag: "後" },
    ];

    // When
    const merged = newestById(rows);

    // Then
    expect(merged.map((row) => row.tag)).toEqual(["新しい", "先"]);
  });
});
