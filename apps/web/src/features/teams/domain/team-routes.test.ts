import { describe, expect, it } from "vitest";
import { teamIdOfPath } from "./team-routes";

describe("teamIdOfPath", () => {
  it("チームの画面の経路から、1つの区切りの値を、IDの形を確かめずにそのまま読む", () => {
    // Given

    // When
    const result = teamIdOfPath("/teams/abc");

    // Then
    expect(result).toBe("abc");
  });
});
