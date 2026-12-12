import { describe, expect, it } from "vitest";
import { formatInviteCode, normalizeInviteCode } from "./invite-code";

describe("formatInviteCode", () => {
  it("12文字を4文字ごとにハイフンで区切る", () => {
    // Given
    const code = "0123456789AB";

    // When
    const formatted = formatInviteCode(code);

    // Then
    expect(formatted).toBe("0123-4567-89AB");
  });

  it("空文字は空文字のままにする", () => {
    expect(formatInviteCode("")).toBe("");
  });
});

describe("normalizeInviteCode", () => {
  it.each([
    ["ハイフン、小文字、O・I・L", "ABCD-efgh-0OIL", "ABCDEFGH0011"],
    ["正規化の要らない入力", "0123456789AB", "0123456789AB"],
    ["Uと空白は変えない", "ab U cd", "AB U CD"],
    ["前後の空白は除かない", " ab12 ", " AB12 "],
    ["ハイフンだけ", "---", ""],
  ])("%sは、%sから%sにする", (_name, input, expected) => {
    // Given

    // When
    const normalized = normalizeInviteCode(input);

    // Then
    expect(normalized).toBe(expected);
  });
});
