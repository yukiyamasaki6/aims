"use client";

import { useState } from "react";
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
import type { PositionedScore } from "./shot-position";

// 点数の入力の状態と操作。操作は、描いた時点の入力の状態とラウンドの状態から判断する。書き込みは、記録の持ち主の意図として渡す。
export function useShotInput(
  roundId: string,
  state: RoundState,
  inProgress: boolean,
) {
  const records = useRoundRecords();
  const [stored, setStored] = useState(() =>
    initialShotInput(state, inProgress),
  );
  // 構成の変化で範囲の外になったマスは、描くときに外し、外したことを状態に残す(他の端末の矢の変化では動かさない)。
  const input = reconcileInput(stored, state.distances);
  if (input !== stored) setStored(input);
  const ctx: ShotInputContext = {
    state,
    userId: records.user(),
    setShot: (cell, value) => records.setShot(roundId, cell, value),
  };

  function update(
    step: (current: ShotInputState, ctx: ShotInputContext) => ShotInputState,
  ) {
    setStored(step(input, ctx));
  }

  return {
    input,
    currentShooter: currentShooter(input, ctx),
    clearable: isClearable(input, state.shots),
    canUndo: input.undoStack.length > 0,
    canRedo: input.redoStack.length > 0,
    score: (scoreStr: string, scoreInt: number) =>
      update((current, c) =>
        scoreShot(current, c, { scoreStr, scoreInt, x: null, y: null }),
      ),
    place: (shot: PositionedScore) =>
      update((current, c) => scoreShot(current, c, shot)),
    clear: () => update(clearShot),
    undo: () => update(undoShot),
    redo: () => update(redoShot),
    changeShooter: (shooterNumber: number) =>
      update((current, c) => changeShooter(current, c, shooterNumber)),
    selectCell: (cell: ShotCell) =>
      update((current, c) => selectCell(current, c, cell)),
    closeKeypad: () => update(closeKeypad),
    discardDistance: (distanceId: string) =>
      update((current) => discardDistance(current, distanceId)),
  };
}

export type ShotInput = ReturnType<typeof useShotInput>;
