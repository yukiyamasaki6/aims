"use client";

import { useReducer, useRef, useState } from "react";
import { useRoundRecords } from "../ledger";
import type { RoundState, ShotCell } from "../rules";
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
  undoShot,
} from "./shot-input";

// 点数の入力の状態と操作。状態と、操作が読むラウンドの状態は、描画をまたいで参照に持つ。
// 続けて押された操作も、前の操作の後の状態(書き込みの戻りの状態)から判断する(描画を待たない)。書き込みは、記録の持ち主の意図として渡す。
export function useShotInput(
  roundId: string,
  state: RoundState,
  inProgress: boolean,
) {
  const records = useRoundRecords();
  const [initial] = useState(() => initialShotInput(state, inProgress));
  const ref = useRef(initial);
  // 構成の変化で範囲の外になったマスは、描く前に外す(他の端末の矢の変化では動かさない)。
  ref.current = reconcileInput(ref.current, state.distances);
  const latestState = useRef(state);
  latestState.current = state;
  const [, rendered] = useReducer((count: number) => count + 1, 0);
  const input = ref.current;

  function update(
    step: (current: ShotInputState, ctx: ShotInputContext) => ShotInputState,
  ) {
    ref.current = step(ref.current, {
      state: latestState.current,
      userId: records.user(),
      setShot: (cell, value) => {
        const applied = records.setShot(roundId, cell, value);
        latestState.current = applied.state;
        return applied;
      },
    });
    rendered();
  }
  // マスの選択は、全ての行へ渡すので、描画をまたいで同じ関数にする(行の部品が、入力のたびに描き直されないため)。
  const latest = useRef(update);
  latest.current = update;
  const [select] = useState(
    () => (cell: ShotCell) =>
      latest.current((current, ctx) => selectCell(current, ctx, cell)),
  );

  return {
    input,
    currentShooter: currentShooter(input, { state, userId: records.user() }),
    clearable: isClearable(input, state.shots),
    canUndo: input.undoStack.length > 0,
    canRedo: input.redoStack.length > 0,
    score: (scoreStr: string, scoreInt: number) =>
      update((current, ctx) => scoreShot(current, ctx, { scoreStr, scoreInt })),
    clear: () => update(clearShot),
    undo: () => update(undoShot),
    redo: () => update(redoShot),
    changeShooter: (shooterNumber: number) =>
      update((current, ctx) => changeShooter(current, ctx, shooterNumber)),
    selectCell: select,
    closeKeypad: () => update(closeKeypad),
    discardDistance: (distanceId: string) =>
      update((current) => discardDistance(current, distanceId)),
  };
}

export type ShotInput = ReturnType<typeof useShotInput>;
