import { describe, expect, it } from "vitest";
import { decrementResendCooldown, validateAuthCode } from "./auth-code";

describe("認証コードの検証", () => {
  it("空は未入力の誤りにする", () => {
    // Given

    // When
    const result = validateAuthCode("");

    // Then
    expect(result).toBe("required");
  });

  it("1文字以上なら誤りなし", () => {
    // Given

    // When
    const result = validateAuthCode("123456");

    // Then
    expect(result).toBeUndefined();
  });
});

describe("再送待機の残り秒数の刻み", () => {
  it("残り秒数が2・1・0のとき、1秒の刻みで1・0・0になり、負にならない", () => {
    // Given

    // When
    const results = [2, 1, 0].map(decrementResendCooldown);

    // Then
    expect(results).toEqual([1, 0, 0]);
  });
});
