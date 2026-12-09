import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Distance } from "@/features/rounds/domain/scorecard-types";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { KeypadButtons } from "./keypad-buttons";
import type { ScoreHistory } from "./use-score-history";
import type { ShotInput } from "./use-shot-input";

const history = {
  canUndo: false,
  canRedo: false,
} as unknown as ScoreHistory;
function inputOf(clearable: boolean) {
  return {
    clearable,
    handleUndo: vi.fn(),
    handleRedo: vi.fn(),
    handleClear: vi.fn(),
    handleScore: vi.fn(),
  } as unknown as ShotInput;
}

describe("KeypadButtons", () => {
  it("距離を指しているとき、戻す・進む・クリアのボタンを表示する", () => {
    // Given

    // When
    const distance = { id: "d1", target_face_id: "f1" } as Distance;
    render(
      <KeypadButtons
        keypadDistance={distance}
        targetFaces={[]}
        history={history}
        input={inputOf(false)}
      />,
      { wrapper: IntlTestProvider },
    );

    // Then
    expect(screen.getByTestId("score-button-undo")).toBeDisabled();
    expect(screen.getByTestId("score-button-redo")).toBeDisabled();
    expect(screen.getByTestId("score-button-clear")).toBeDisabled();
  });

  it("指しているマスに矢があるときだけ、クリアのボタンを押せる", () => {
    // Given
    const distance = { id: "d1", target_face_id: "f1" } as Distance;

    // When
    render(
      <KeypadButtons
        keypadDistance={distance}
        targetFaces={[]}
        history={history}
        input={inputOf(true)}
      />,
      { wrapper: IntlTestProvider },
    );

    // Then
    expect(screen.getByTestId("score-button-clear")).toBeEnabled();
  });
});
