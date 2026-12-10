import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { RoundState } from "../domain/round-tables";
import type { Distance, RoundOwner, Shot } from "../domain/scorecard-types";
import type { Pointer } from "../domain/shot-pointer";
import type { SyncOperation } from "../domain/sync-events";
import { createFakeRoundProcedures } from "./round-stores-test-helpers";
import { RoundProceduresProvider } from "./rounds-context";
import type { ScoreHistory } from "./use-score-history";
import { useShotInput } from "./use-shot-input";

const distance: Distance = {
  id: "d-1",
  position_key: "a",
  distance: 70,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-1",
  is_marked: true,
};

function cell(endNumber: number, shotNumber: number) {
  return { distanceId: "d-1", endNumber, shotNumber };
}

// 番号1は別の所有者、番号3は認証中の利用者`user-1`が持ち、番号2はどの所有者も持たない。
const owners: RoundOwner[] = [
  { user_id: "user-other", shooter_number: 1, name: "佐藤" },
  { user_id: "user-1", shooter_number: 3, name: "わたなべ" },
  { user_id: "user-numberless", shooter_number: null, name: "鈴木" },
];

function shot(endNumber: number, shotNumber: number, shooterNumber = 3): Shot {
  return {
    distance_id: "d-1",
    end_number: endNumber,
    shot_number: shotNumber,
    score_str: "10",
    score_int: 10,
    shooter_number: shooterNumber,
  };
}

// 操作の入口へ状態を直接与える。
function setup(
  options: {
    pointer?: Pointer;
    distances?: Distance[];
    history?: Partial<ScoreHistory>;
    shots?: Shot[];
    // 選んでいる射手の番号。
    chosen?: number;
    resultShots?: Shot[];
    procedures?: ReturnType<typeof createFakeRoundProcedures>;
  } = {},
) {
  const procedures = options.procedures ?? createFakeRoundProcedures();
  // 追記の結果の画面の状態は、テストが与える矢を持つ。
  const append = vi.fn(
    (_operation: SyncOperation) =>
      ({ shots: options.resultShots ?? [] }) as RoundState,
  );
  const setPointer = vi.fn();
  const setChosen = vi.fn();
  const history = {
    canUndo: false,
    canRedo: false,
    recordHistory: vi.fn(),
    undo: vi.fn(() => null),
    redo: vi.fn(() => null),
    discardDistance: vi.fn(),
    ...options.history,
  } as ScoreHistory;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RoundProceduresProvider procedures={procedures}>
      {children}
    </RoundProceduresProvider>
  );
  const { result } = renderHook(
    () =>
      useShotInput({
        distances: options.distances ?? [distance],
        shots: options.shots ?? [],
        owners,
        chosen: options.chosen,
        setChosen,
        pointer: options.pointer === undefined ? cell(1, 1) : options.pointer,
        setPointer,
        append,
        history,
      }),
    { wrapper },
  );
  return { input: result.current, append, history, setPointer, setChosen };
}

describe("useShotInput", () => {
  it.each([
    ["矢のあるマスを指すとき", cell(1, 1), true],
    ["空のマスを指すとき", cell(1, 2), false],
    ["何も指していないとき", null, false],
  ])(
    "クリアを使えるかは、指しているマスに矢があるかで決まる(%s)",
    (_case, pointer, clearable) => {
      // Given
      // When
      const { input } = setup({ pointer, shots: [shot(1, 1)] });

      // Then
      expect(input.clearable).toBe(clearable);
    },
  );

  it("空のマスへ点数を書くと、そのマスをマスで指す認証中の所有者の射手番号の記録を積み、矢のIDを持たず、取り消しの列へ記録する", () => {
    // Given
    const { input, append, history } = setup({ pointer: cell(2, 3) });

    // When
    input.handleScore("10", 10);

    // Then
    expect(append).toHaveBeenCalledTimes(1);
    const operation = append.mock.calls[0][0];
    expect(operation).toMatchObject({
      type: "shot.recorded",
      distanceId: "d-1",
      endNumber: 2,
      shotNumber: 3,
      scoreStr: "10",
      scoreInt: 10,
      shooterNumber: 3,
    });
    expect(operation).not.toHaveProperty("shotId");
    expect(history.recordHistory).toHaveBeenCalledWith({
      ...cell(2, 3),
      before: { alive: false },
      after: { alive: true, scoreStr: "10", scoreInt: 10, shooterNumber: 3 },
    });
  });

  it("空のマスへ書いた後に指すマスは、追記の結果の画面の状態から決まり、埋まったマスを飛ばす", () => {
    // Given
    const { input, setPointer } = setup({
      pointer: cell(1, 1),
      resultShots: [shot(1, 1), shot(1, 2)],
    });

    // When
    input.handleScore("10", 10);

    // Then
    expect(setPointer).toHaveBeenCalledWith(cell(1, 3));
  });

  it("エンドの最後のマスへ書くと、次のエンドの最初の空のマスを指す", () => {
    // Given
    const { input, setPointer } = setup({
      pointer: cell(1, 3),
      resultShots: [shot(1, 1), shot(1, 2), shot(1, 3)],
    });

    // When
    input.handleScore("10", 10);

    // Then
    expect(setPointer).toHaveBeenCalledWith(cell(2, 1));
  });

  it("記録済みのマスへ点数を書くと、直す前の点数を取り消しの列へ記録し、同じマスを指したままにする", () => {
    // Given
    const { input, history, setPointer } = setup({
      pointer: cell(1, 2),
      shots: [shot(1, 2)],
      resultShots: [shot(1, 2)],
    });

    // When
    input.handleScore("9", 9);

    // Then
    expect(history.recordHistory).toHaveBeenCalledWith({
      ...cell(1, 2),
      before: { alive: true, scoreStr: "10", scoreInt: 10, shooterNumber: 3 },
      after: { alive: true, scoreStr: "9", scoreInt: 9, shooterNumber: 3 },
    });
    expect(setPointer).toHaveBeenCalledWith(cell(1, 2));
  });

  it("どの所有者も持たない番号の矢のマスを、別の番号を選んだまま直すと、矢の番号の記録を積む", () => {
    // Given
    const { input, append } = setup({
      pointer: cell(1, 2),
      shots: [shot(1, 2, 2)],
      resultShots: [shot(1, 2, 2)],
      chosen: 4,
    });

    // When
    input.handleScore("9", 9);

    // Then
    expect(append.mock.calls[0][0]).toMatchObject({
      type: "shot.recorded",
      scoreStr: "9",
      shooterNumber: 2,
    });
  });

  it("空のマス(取り消し済みのマスを含む)へ書くと、選択の番号の記録を積み、前の状態は空にする", () => {
    // Given
    // 取り消した矢のマスは、画面の矢には無い。
    const { input, append, history } = setup({
      pointer: cell(1, 2),
      shots: [],
      chosen: 4,
    });

    // When
    input.handleScore("9", 9);

    // Then
    expect(append.mock.calls[0][0]).toMatchObject({ shooterNumber: 4 });
    expect(history.recordHistory).toHaveBeenCalledWith(
      expect.objectContaining({ before: { alive: false } }),
    );
  });

  it("番号を持たない所有者が選ばずに空のマスへ書くと、射手1の記録を積む", () => {
    // Given
    const procedures = createFakeRoundProcedures();
    procedures.recordUserId.mockReturnValue("user-numberless");
    const { input, append } = setup({ procedures });

    // When
    input.handleScore("10", 10);

    // Then
    expect(append.mock.calls[0][0]).toMatchObject({
      type: "shot.recorded",
      shooterNumber: 1,
    });
  });

  it("矢のあるマスを指して射手を変えると、選択を変え、点数が同じで番号だけ違う記録を1件積んで、取り消しの列へ記録する", () => {
    // Given
    const { input, append, history, setChosen, setPointer } = setup({
      pointer: cell(1, 2),
      shots: [shot(1, 2)],
    });

    // When
    input.handleShooterChange(2);

    // Then
    expect(setChosen).toHaveBeenCalledWith(2);
    expect(append).toHaveBeenCalledTimes(1);
    expect(append.mock.calls[0][0]).toMatchObject({
      type: "shot.recorded",
      endNumber: 1,
      shotNumber: 2,
      scoreStr: "10",
      scoreInt: 10,
      shooterNumber: 2,
    });
    expect(history.recordHistory).toHaveBeenCalledExactlyOnceWith({
      ...cell(1, 2),
      before: { alive: true, scoreStr: "10", scoreInt: 10, shooterNumber: 3 },
      after: { alive: true, scoreStr: "10", scoreInt: 10, shooterNumber: 2 },
    });
    expect(setPointer).not.toHaveBeenCalled();
  });

  it.each([
    ["矢と同じ番号を選ぶ", cell(1, 2), 3],
    ["空のマスを指して番号を選ぶ", cell(1, 1), 2],
    ["何も指さずに番号を選ぶ", null, 2],
  ])("%sと、選択だけを変え、何も積まない", (_name, pointer, number) => {
    // Given
    const { input, append, history, setChosen } = setup({
      pointer,
      shots: [shot(1, 2)],
    });

    // When
    input.handleShooterChange(number);

    // Then
    expect(setChosen).toHaveBeenCalledWith(number);
    expect(append).not.toHaveBeenCalled();
    expect(history.recordHistory).not.toHaveBeenCalled();
  });

  it.each([
    ["矢のあるマス", cell(1, 2), [[2]]],
    ["空のマス", cell(1, 1), []],
  ])(
    "%sを選ぶと、そのマスを指し、矢があれば選択をその番号にする",
    (_name, target, chosenCalls) => {
      // Given
      const { input, append, setPointer, setChosen } = setup({
        shots: [shot(1, 2, 2)],
      });

      // When
      input.selectCell(target);

      // Then
      expect(setPointer).toHaveBeenCalledWith(target);
      expect(setChosen.mock.calls).toEqual(chosenCalls);
      expect(append).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["戻る", "handleUndo", "undo", 3],
    ["進む", "handleRedo", "redo", 2],
  ] as const)(
    "番号の付け替えを%sと、その状態の番号の記録を積み、指すマスと選択が従う",
    (_name, handle, take, shooterNumber) => {
      // Given
      const alive = { alive: true as const, scoreStr: "10", scoreInt: 10 };
      const entry = {
        ...cell(1, 2),
        before: { ...alive, shooterNumber: 3 },
        after: { ...alive, shooterNumber: 2 },
      };
      const { input, append, setPointer, setChosen } = setup({
        shots: [shot(1, 2, 4)],
        history: { [take]: vi.fn(() => entry) },
      });

      // When
      input[handle]();

      // Then
      expect(append.mock.calls[0][0]).toMatchObject({
        type: "shot.recorded",
        scoreStr: "10",
        shooterNumber,
      });
      expect(setPointer).toHaveBeenCalledWith(cell(1, 2));
      expect(setChosen).toHaveBeenCalledExactlyOnceWith(shooterNumber);
    },
  );

  it("記録済みのマスをクリアすると、そのマスのクリアを積み、指すマスは変えない", () => {
    // Given
    const { input, append, history, setPointer } = setup({
      pointer: cell(1, 2),
      shots: [shot(1, 2)],
    });

    // When
    input.handleClear();

    // Then
    expect(append.mock.calls[0][0]).toMatchObject({
      type: "shot.cleared",
      distanceId: "d-1",
      endNumber: 1,
      shotNumber: 2,
    });
    expect(history.recordHistory).toHaveBeenCalledTimes(1);
    expect(setPointer).not.toHaveBeenCalled();
  });

  it("矢の無い状態へ戻ると、そのマスのクリアを積んでそのマスを指し、選択は変えない", () => {
    // Given
    const entry = {
      ...cell(1, 2),
      before: { alive: false as const },
      after: {
        alive: true as const,
        scoreStr: "10",
        scoreInt: 10,
        shooterNumber: 3,
      },
    };
    const { input, append, setPointer, setChosen } = setup({
      history: { undo: vi.fn(() => entry) },
    });

    // When
    input.handleUndo();

    // Then
    expect(append.mock.calls[0][0]).toMatchObject({
      type: "shot.cleared",
      endNumber: 1,
      shotNumber: 2,
    });
    expect(setPointer).toHaveBeenCalledWith(cell(1, 2));
    expect(setChosen).not.toHaveBeenCalled();
  });

  it("空のマスを指しているときのクリアは、何も積まず、履歴も指すマスも変えない", () => {
    // Given
    const { input, append, history, setPointer } = setup();

    // When
    input.handleClear();

    // Then
    expect(append).not.toHaveBeenCalled();
    expect(history.recordHistory).not.toHaveBeenCalled();
    expect(setPointer).not.toHaveBeenCalled();
  });

  it("何も指していないときの点数は、何も積まない", () => {
    // Given
    const { input, append } = setup({ pointer: null });

    // When
    input.handleScore("10", 10);

    // Then
    expect(append).not.toHaveBeenCalled();
  });
});
