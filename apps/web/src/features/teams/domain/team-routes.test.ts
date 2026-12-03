import { describe, expect, it } from "vitest";
import { teamFramePathOf, teamIdOfPath } from "./team-routes";

const TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

describe("teamIdOfPath", () => {
  it("チームの画面の経路から、チームのIDを読む", () => {
    // Given

    // When
    const result = teamIdOfPath(`/teams/${TEAM_ID}`);

    // Then
    expect(result).toBe(TEAM_ID);
  });

  it.each([
    "/teams",
    "/teams/_",
    "/teams/abc",
    `/teams/${TEAM_ID}0`,
    `/teams/${TEAM_ID}/`,
    `/teams/${TEAM_ID}/members`,
    `/rounds/${TEAM_ID}`,
  ])("%sは、チームのIDを持たないためnullにする", (pathname) => {
    // Given

    // When
    const result = teamIdOfPath(pathname);

    // Then
    expect(result).toBeNull();
  });
});

describe("teamFramePathOf", () => {
  it.each([
    ["/teams", "/teams"],
    ["/teams/new", "/teams/new"],
    [`/teams/${TEAM_ID}`, "/teams/_"],
    ["/teams/abc", "/teams/_"],
  ])("%sは、枠の経路%sにする", (pathname, frame) => {
    // Given

    // When
    const result = teamFramePathOf(pathname);

    // Then
    expect(result).toBe(frame);
  });

  it.each([
    "/teams/",
    "/teams/a/b",
    "/teamsx",
    "/rounds",
    `/rounds/${TEAM_ID}`,
  ])("%sは、枠を持たないためnullにする", (pathname) => {
    // Given

    // When
    const result = teamFramePathOf(pathname);

    // Then
    expect(result).toBeNull();
  });
});
