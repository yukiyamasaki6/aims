import { describe, expect, it } from "vitest";
import { FRAME_PATHS } from "@/routes";
import { framePathOf } from "./frame-routes";

const ID = "123e4567-e89b-12d3-a456-426614174000";

describe("framePathOf", () => {
  it.each(FRAME_PATHS)("枠の経路%sは、その枠にする", (framePath) => {
    // Given
    // When
    const result = framePathOf(framePath);

    // Then
    expect(result).toBe(framePath);
  });

  it.each([
    [`/rounds/${ID}`, "/rounds/_"],
    ["/rounds/abc", "/rounds/_"],
    [`/teams/${ID}`, "/teams/_"],
    ["/teams/abc", "/teams/_"],
  ])("IDを含む%sは、全てのIDで共有する枠%sにする", (pathname, expected) => {
    // Given
    // When
    const result = framePathOf(pathname);

    // Then
    expect(result).toBe(expected);
  });

  it.each([
    "/",
    "/signin",
    "/rounds/",
    "/rounds/abc/x",
    "/rounds/new/x",
    "/roundsx",
    "/teams/",
    "/teams/a/b",
    "/teamsx",
    "/__shell/rounds",
    "/settings",
  ])("%sは、枠を持たないためnullにする", (pathname) => {
    // Given
    // When
    const result = framePathOf(pathname);

    // Then
    expect(result).toBeNull();
  });
});
