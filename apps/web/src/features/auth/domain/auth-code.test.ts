import { describe, expect, it } from "vitest";
import {
  AUTH_CODE_LENGTH,
  decrementResendCooldown,
  RESEND_COOLDOWN_SECONDS,
  validateAuthCode,
} from "./auth-code";

describe("認証コードの桁数", () => {
  it("6桁である(入力欄の上限に使う)", () => {
    // Given

    // When
    const length = AUTH_CODE_LENGTH;

    // Then
    expect(length).toBe(6);
  });
});

describe("認証コードの検証", () => {
  it("空は未入力の誤りにする", () => {
    // Given

    // When
    const result = validateAuthCode("");

    // Then
    expect(result).toBe("required");
  });

  it.each([
    ["6桁の数字", "123456"],
    ["5桁(桁数を誤りにしない)", "12345"],
    ["7桁(桁数を誤りにしない)", "1234567"],
    ["英字を含む(文字種を誤りにしない)", "12a456"],
    ["空白だけ", "      "],
  ])("1文字以上なら誤りなし(%s)", (_name, code) => {
    // Given

    // When
    const result = validateAuthCode(code);

    // Then
    expect(result).toBeUndefined();
  });
});

describe("再送の待ち時間", () => {
  it("待ち時間は60秒", () => {
    // Given

    // When
    const seconds = RESEND_COOLDOWN_SECONDS;

    // Then
    expect(seconds).toBe(60);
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
