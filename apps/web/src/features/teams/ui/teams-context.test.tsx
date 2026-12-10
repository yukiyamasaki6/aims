import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTeamCommands } from "./teams-context";

describe("useTeamCommands", () => {
  it("TeamCommandsProviderの外で使うと、投げる", () => {
    // Given
    // Reactが描画中の例外を出力するため、出力を止める。
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const render = () => renderHook(() => useTeamCommands());

    // Then
    expect(render).toThrow("TeamCommandsProvider がありません。");
    vi.restoreAllMocks();
  });
});
