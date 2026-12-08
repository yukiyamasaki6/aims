import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TeamCommands } from "../application/team-commands";
import { TeamCommandsProvider, useTeamCommands } from "./teams-context";

describe("useTeamCommands", () => {
  it("TeamCommandsProviderが渡した手続きを返す", () => {
    // Given
    const commands = {} as TeamCommands;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TeamCommandsProvider commands={commands} whenOnline={vi.fn()}>
        {children}
      </TeamCommandsProvider>
    );

    // When
    const { result } = renderHook(() => useTeamCommands(), { wrapper });

    // Then
    expect(result.current).toBe(commands);
  });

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
