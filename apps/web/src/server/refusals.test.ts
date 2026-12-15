import { describe, expect, it } from "vitest";
import { type DbRefusal, isRefusal } from ".";

const refusal: DbRefusal = { code: "23514", raised: "team_admin_required" };

describe("isRefusal", () => {
  it("エラーの符号と文言の両方が拒否と一致するとき、その拒否である", () => {
    // Given
    const response = {
      error: { code: "23514", message: "team_admin_required" },
    };

    // When
    const matched = isRefusal(response, refusal);

    // Then
    expect(matched).toBe(true);
  });

  it.each([
    ["符号だけが違う", { code: "P0001", message: "team_admin_required" }],
    ["文言だけが違う", { code: "23514", message: "other_check" }],
    ["符号が無い", { code: undefined, message: "team_admin_required" }],
  ])("エラーの%sとき、その拒否ではない", (_name, error) => {
    // Given
    const response = { error };

    // When
    const matched = isRefusal(response, refusal);

    // Then
    expect(matched).toBe(false);
  });

  it("エラーが無いとき、拒否ではない", () => {
    // Given
    const response = { error: null };

    // When
    const matched = isRefusal(response, refusal);

    // Then
    expect(matched).toBe(false);
  });
});
