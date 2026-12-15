// 点数の入力の判断。書き込みの口は、矢の配列を書き換える偽物にする(記録の持ち主の規則は`ledger`のテストが確かめる)。
import { describe, expect, it, vi } from "vitest";
import {
  type RoundOwner,
  type Shot,
  type ShotCell,
  type ShotValue,
  shotValueAt,
} from "../rules";
import { distanceOf, shotOf } from "./scorecard-test-helpers";
import {
  changeShooter,
  clearShot,
  closeKeypad,
  currentShooter,
  discardDistance,
  initialShotInput,
  isClearable,
  reconcileInput,
  redoShot,
  type ShotInputContext,
  type ShotInputState,
  scoreShot,
  selectCell,
  selectedShooterNumber,
  undoShot,
} from "./shot-input";

const d1 = distanceOf("d-1", { total_ends: 2, arrows_per_end: 3 });
const d2 = distanceOf("d-2", {
  position_key: "b",
  total_ends: 2,
  arrows_per_end: 3,
});
const ME = "me";

function cell(distanceId: string, endNumber: number, shotNumber: number) {
  return { distanceId, endNumber, shotNumber };
}

// 矢の配列を持ち、書き込みで書き換える偽の口。
function createRound(shots: Shot[] = [], owners: RoundOwner[] = []) {
  const state = { distances: [d1, d2], shots, owners };
  const setShot = vi.fn((target: ShotCell, value: ShotValue | null) => {
    const before = shotValueAt(state.shots, target);
    const rest = state.shots.filter(
      (s) =>
        !(
          s.distance_id === target.distanceId &&
          s.end_number === target.endNumber &&
          s.shot_number === target.shotNumber
        ),
    );
    state.shots = value
      ? [
          ...rest,
          shotOf(
            target.distanceId,
            target.endNumber,
            target.shotNumber,
            value.scoreStr,
            value.shooterNumber,
          ),
        ]
      : rest;
    return { state: { ...state }, before };
  });
  const ctx: ShotInputContext = {
    get state() {
      return { ...state };
    },
    userId: ME,
    setShot,
  };
  return { state, ctx, setShot };
}

function inputAt(pointer: ShotCell | null): ShotInputState {
  return { ...initialShotInput({ distances: [], shots: [] }, false), pointer };
}

const NINE = { scoreStr: "9", scoreInt: 9 };
const TEN = { scoreStr: "10", scoreInt: 10 };

describe("initialShotInput", () => {
  it("入力中のラウンドは最初の空のマスを指し、そうでなければ何も指さない", () => {
    const state = { distances: [d1], shots: [shotOf("d-1", 1, 1)] };
    expect(initialShotInput(state, true).pointer).toEqual(cell("d-1", 1, 2));
    expect(initialShotInput(state, false).pointer).toBeNull();
  });
});

describe("selectedShooterNumber", () => {
  const owners: RoundOwner[] = [{ user_id: ME, shooter_number: 3, name: null }];

  it("選んだ番号、無ければ操作する利用者の番号、どちらも無ければ1", () => {
    expect(selectedShooterNumber(owners, ME, 2)).toBe(2);
    expect(selectedShooterNumber(owners, ME, undefined)).toBe(3);
    expect(selectedShooterNumber(owners, "other", undefined)).toBe(1);
  });
});

describe("scoreShot", () => {
  it("空のマスへ書くと次の空のマスへ進み、戻すの列へ積み、進むの列を捨てる", () => {
    const { ctx, setShot } = createRound();
    const staleRedo = {
      cell: cell("d-1", 2, 1),
      before: null,
      after: { ...TEN, shooterNumber: 1 },
    };
    const start = { ...inputAt(cell("d-1", 1, 1)), redoStack: [staleRedo] };

    const next = scoreShot(start, ctx, NINE);

    expect(setShot).toHaveBeenCalledWith(cell("d-1", 1, 1), {
      ...NINE,
      shooterNumber: 1,
    });
    expect(next.pointer).toEqual(cell("d-1", 1, 2));
    expect(next.undoStack).toHaveLength(1);
    expect(next.redoStack).toEqual([]);
    expect(next.moves).toBe(1);
  });

  it("記録済みのマスを直すと、そのマスに留まり、そのマスの射手の番号で書く", () => {
    const { ctx, setShot } = createRound([shotOf("d-1", 1, 1, "9", 2)]);

    const next = scoreShot(inputAt(cell("d-1", 1, 1)), ctx, TEN);

    expect(setShot).toHaveBeenCalledWith(cell("d-1", 1, 1), {
      ...TEN,
      shooterNumber: 2,
    });
    expect(next.pointer).toEqual(cell("d-1", 1, 1));
  });

  it("何も指していなければ何もしない", () => {
    const { ctx, setShot } = createRound();
    const start = inputAt(null);
    expect(scoreShot(start, ctx, NINE)).toBe(start);
    expect(setShot).not.toHaveBeenCalled();
  });
});

describe("clearShot・isClearable", () => {
  it("矢のあるマスを消し、マスは指したまま、戻すの列へ積む", () => {
    const { ctx, state } = createRound([shotOf("d-1", 1, 1)]);
    const start = inputAt(cell("d-1", 1, 1));

    const clearable = isClearable(start, state.shots);
    const next = clearShot(start, ctx);

    expect(clearable).toBe(true);
    expect(state.shots).toEqual([]);
    expect(next.pointer).toEqual(cell("d-1", 1, 1));
    expect(next.undoStack).toHaveLength(1);
  });

  it("空のマスや何も指していないときは何もしない", () => {
    const { ctx } = createRound();
    const empty = inputAt(cell("d-1", 1, 1));
    expect(isClearable(empty, [])).toBe(false);
    expect(clearShot(empty, ctx)).toBe(empty);
    const none = inputAt(null);
    expect(clearShot(none, ctx)).toBe(none);
  });
});

describe("undoShot・redoShot", () => {
  it("戻すと書く前の値でそのマスを書いて指し、進むと書いた値で書き、射手の選択をその番号にする", () => {
    const { ctx, state } = createRound();
    const scored = scoreShot(
      { ...inputAt(cell("d-1", 1, 1)), chosen: 2 },
      ctx,
      NINE,
    );

    const undone = undoShot(scored, ctx);
    const afterUndo = [...state.shots];
    const redone = redoShot(undone, ctx);

    expect(afterUndo).toEqual([]);
    expect(undone.pointer).toEqual(cell("d-1", 1, 1));
    expect(undone.chosen).toBe(2);
    expect(undone.undoStack).toHaveLength(0);
    expect(undone.redoStack).toHaveLength(1);
    expect(state.shots).toEqual([shotOf("d-1", 1, 1, "9", 2)]);
    expect(redone.chosen).toBe(2);
    expect(redone.undoStack).toHaveLength(1);
    expect(redone.redoStack).toHaveLength(0);
    // 戻す・進むも、指すマスを決める操作として数える。
    expect([scored.moves, undone.moves, redone.moves]).toEqual([1, 2, 3]);
  });

  it("戻すで矢のある値に戻すと、射手の選択をその矢の番号にする", () => {
    const { ctx } = createRound([shotOf("d-1", 1, 1, "8", 3)]);
    const fixed = scoreShot(
      { ...inputAt(cell("d-1", 1, 1)), chosen: 1 },
      ctx,
      NINE,
    );

    expect(undoShot(fixed, ctx).chosen).toBe(3);
  });

  it("列が空なら何もしない", () => {
    const { ctx, setShot } = createRound();
    const start = inputAt(null);
    expect(undoShot(start, ctx)).toBe(start);
    expect(redoShot(start, ctx)).toBe(start);
    expect(setShot).not.toHaveBeenCalled();
  });
});

describe("selectCell", () => {
  it("矢のあるマスは選択をその番号にし、空のマスでは選択を変えない", () => {
    const { ctx } = createRound([shotOf("d-1", 1, 1, "9", 4)]);
    const start = { ...inputAt(null), chosen: 2 };

    const filled = selectCell(start, ctx, cell("d-1", 1, 1));
    const empty = selectCell(start, ctx, cell("d-1", 1, 2));

    expect(filled).toMatchObject({ pointer: cell("d-1", 1, 1), chosen: 4 });
    expect(empty).toMatchObject({ pointer: cell("d-1", 1, 2), chosen: 2 });
    expect(empty.moves).toBe(1);
  });
});

describe("changeShooter・currentShooter", () => {
  it("矢のあるマスで射手を変えると、点数を変えずにその矢を選んだ射手の矢にし、戻すの対象にする", () => {
    const { ctx, state } = createRound([shotOf("d-1", 1, 1, "X", 1)]);
    const start = inputAt(cell("d-1", 1, 1));

    const next = changeShooter(start, ctx, 2);

    expect(state.shots).toEqual([shotOf("d-1", 1, 1, "X", 2)]);
    expect(next.chosen).toBe(2);
    expect(next.undoStack).toHaveLength(1);
    expect(currentShooter(next, ctx)).toBe(2);
  });

  it("空のマス・何も指していない・同じ射手では、選択だけを変える", () => {
    const { ctx, setShot } = createRound([shotOf("d-1", 1, 1, "X", 2)]);

    const empty = changeShooter(inputAt(cell("d-1", 1, 2)), ctx, 3);
    const none = changeShooter(inputAt(null), ctx, 3);
    const same = changeShooter(inputAt(cell("d-1", 1, 1)), ctx, 2);

    expect(setShot).not.toHaveBeenCalled();
    expect([empty.chosen, none.chosen, same.chosen]).toEqual([3, 3, 2]);
    expect(currentShooter(empty, ctx)).toBe(3);
  });

  it("矢のあるマスはその矢の番号を、空のマスは選択している番号を示す", () => {
    const owners: RoundOwner[] = [
      { user_id: ME, shooter_number: 2, name: null },
    ];
    const { ctx } = createRound([shotOf("d-1", 1, 1, "X", 4)], owners);
    expect(currentShooter(inputAt(cell("d-1", 1, 1)), ctx)).toBe(4);
    expect(currentShooter(inputAt(cell("d-1", 1, 2)), ctx)).toBe(2);
  });
});

describe("closeKeypad・discardDistance・reconcileInput", () => {
  it("テンキーを格納すると何も指さない", () => {
    expect(closeKeypad(inputAt(cell("d-1", 1, 1))).pointer).toBeNull();
  });

  it("距離の構成の変更・削除では、その距離の書き込みだけを捨てる", () => {
    const { ctx } = createRound();
    let input = scoreShot(inputAt(cell("d-1", 1, 1)), ctx, NINE);
    input = scoreShot({ ...input, pointer: cell("d-2", 1, 1) }, ctx, NINE);
    input = undoShot(input, ctx);

    const next = discardDistance(input, "d-2");

    expect(next.undoStack.map((e) => e.cell.distanceId)).toEqual(["d-1"]);
    expect(next.redoStack).toEqual([]);
  });

  it("範囲の外になったマスを外し、変わらなければ同じ値を返す", () => {
    const inRange = inputAt(cell("d-1", 2, 3));
    expect(reconcileInput(inRange, [d1])).toBe(inRange);
    expect(reconcileInput(inRange, [d2]).pointer).toBeNull();
  });
});
