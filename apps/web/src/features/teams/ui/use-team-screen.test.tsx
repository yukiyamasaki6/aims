import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import type { TeamResult } from "../domain/team";
import { useTeamOperations } from "./use-team-screen";

describe("useTeamOperations", () => {
  describe("画面を移る操作", () => {
    it("応答を待つ間に画面を離れると、成功しても移らず、読み直さない", async () => {
      // Given
      const reload = vi.fn();
      const leave = vi.fn();
      const reply = Promise.withResolvers<TeamResult>();
      const { result, unmount } = renderHook(
        () => useTeamOperations<never>(reload),
        { wrapper: IntlTestProvider },
      );
      let running: Promise<void> = Promise.resolve();
      act(() => {
        running = result.current.run(
          "leaveTeam",
          () => reply.promise,
          leave,
          "dialog",
        );
      });
      unmount();

      // When
      reply.resolve({ status: "ok", data: null });
      await running;

      // Then
      expect(leave).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });
  });
});
