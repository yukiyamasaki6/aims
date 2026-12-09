import { describe, expect, it } from "vitest";
import { teamIdOfPath } from "./team-routes";

const TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

describe("teamIdOfPath", () => {
  it("チームの画面の経路から、チームのIDを読む", () => {
    // Given

    // When
    const result = teamIdOfPath(`/teams/${TEAM_ID}`);

    // Then
    expect(result).toBe(TEAM_ID);
  });

  it("IDの形は確かめず、1つの区切りの値をそのまま読む", () => {
    // Given

    // When
    const result = teamIdOfPath("/teams/abc");

    // Then
    expect(result).toBe("abc");
  });
});
