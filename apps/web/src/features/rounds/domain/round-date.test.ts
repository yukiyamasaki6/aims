import { describe, expect, it } from "vitest";
import { formatCardDate } from "./round-date";

describe("formatCardDate", () => {
  it("ISO形式の日付を、ゼロ埋めのままスラッシュ区切りにする", () => {
    // Given
    const date = "2026-05-01";

    // When
    const formatted = formatCardDate(date);

    // Then
    expect(formatted).toBe("2026/05/01");
  });
});
