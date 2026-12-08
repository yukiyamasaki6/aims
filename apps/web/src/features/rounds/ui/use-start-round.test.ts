import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { Preset } from "../domain/preset";
import { createFakeRoundProcedures } from "./round-stores-test-helpers";
import { RoundProceduresProvider } from "./rounds-context";
import { useStartRound } from "./use-start-round";

const fake = createFakeRoundProcedures();
const startRound = fake.roundStart.startRound;

const preset: Preset = {
  id: "p1",
  name: "70m",
  format: "outdoor",
  bow_type: "recurve",
  preset_distances: [],
};

function setup(selected: Preset | null = null, mounted = { current: true }) {
  const hook = renderHook(() => useStartRound(selected, mounted), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(RoundProceduresProvider, {
        procedures: fake,
        children,
      }),
  });
  return { ...hook, mounted };
}

beforeEach(() => {
  startRound.mockReset();
  startRound.mockResolvedValue(undefined);
});

describe("useStartRound", () => {
  describe("handleStart", () => {
    it.each([
      ["プリセット未選択", null],
      ["選択中のプリセット", preset],
    ])("%sを渡してストアのstartRoundを呼ぶ", async (_name, selected) => {
      // Given
      const { result } = setup(selected);

      // When
      await act(async () => {
        await result.current.handleStart();
      });

      // Then
      expect(startRound).toHaveBeenCalledExactlyOnceWith(
        selected,
        expect.any(Function),
      );
    });

    it("渡す判定は、マウント中は真を返し、アンマウントを表す値に変わると偽を返す", async () => {
      // Given
      const { result, mounted } = setup();

      // When
      await act(async () => {
        await result.current.handleStart();
      });
      const isCurrent = startRound.mock.calls[0][1] as () => boolean;
      const whileMounted = isCurrent();
      mounted.current = false;

      // Then
      expect(whileMounted).toBe(true);
      expect(isCurrent()).toBe(false);
    });

    it("開始の後も、実行中を戻さない", async () => {
      // Given
      const { result } = setup();

      // When
      await act(async () => {
        await result.current.handleStart();
      });

      // Then
      expect(result.current.submitting).toBe(true);
    });
  });
});
