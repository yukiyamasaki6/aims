import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createFakeHistoryViewMemory } from "../application/fake-history-view-memory-test-helpers";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";
import { useHistoryView } from "./use-history-view";

describe("useHistoryView", () => {
  it("最初の描画では条件を持たず、表示の開始後に記憶した条件を返す", async () => {
    // Given
    const input: HistoryInput = {
      ...DEFAULT_HISTORY_INPUT,
      format: "indoor",
      dateDirection: "asc",
    };
    const { memory } = createFakeHistoryViewMemory(input);
    const renders: (HistoryInput | null)[] = [];

    // When
    const { result } = renderHook(() => {
      const controls = useHistoryView(memory);
      renders.push(controls.input);
      return controls;
    });

    // Then
    expect(renders[0]).toBeNull();
    await waitFor(() => expect(result.current.input).toEqual(input));
  });

  it("条件を確定すると、状態と記憶の両方が変わる", async () => {
    // Given
    const fake = createFakeHistoryViewMemory();
    const { result } = renderHook(() => useHistoryView(fake.memory));
    await waitFor(() => expect(result.current.input).not.toBeNull());
    const next: HistoryInput = {
      ...DEFAULT_HISTORY_INPUT,
      unit: "distance",
      distanceRow: { distance: 70, targetFaceId: null },
    };

    // When
    act(() => result.current.applyInput(next));

    // Then
    expect(result.current.input).toEqual(next);
    expect(fake.stored()).toEqual(next);
  });
});
