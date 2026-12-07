import { describe, expect, it } from "vitest";
import { notices } from "./notices";

describe("notices", () => {
  it("型で止まらない誤りが無い: publishedAtが日時として解釈できて重複せず、本文が空白だけでない", () => {
    // Given
    const stamps = notices.map((n) => n.publishedAt);

    // When
    const unparsable = stamps.filter((s) => Number.isNaN(Date.parse(s)));
    const duplicated = stamps.filter((s, i) => stamps.indexOf(s) !== i);
    const blank = notices
      .filter((n) => n.body.trim() === "")
      .map((n) => n.publishedAt);

    // Then
    expect({ unparsable, duplicated, blank }).toEqual({
      unparsable: [],
      duplicated: [],
      blank: [],
    });
  });
});
