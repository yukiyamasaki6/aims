import { useState } from "react";
import type { RoundScreen } from "../application/round-window";
import { isRoundInProgress } from "../domain/round-retention";
import type { RoundState } from "../domain/round-tables";
import type { SyncOperation } from "../domain/sync-events";
import { useRoundProcedures } from "./rounds-context";
import { useDistanceEditing } from "./use-distance-editing";
import { useKeypad } from "./use-keypad";
import { useReconciledPointer } from "./use-reconciled-pointer";
import { useScoreHistory } from "./use-score-history";
import { useShotInput } from "./use-shot-input";

// 矢の入力に関わる状態(ポインタ、テンキー、履歴、入力)。
function useScorecardInput(
  state: RoundState,
  append: (operation: SyncOperation) => RoundState,
  inProgress: boolean,
) {
  const { distances, shots, owners } = state;
  const [pointer, setPointer] = useReconciledPointer(
    inProgress,
    distances,
    shots,
  );
  const keypad = useKeypad({ pointer, distances, setPointer });
  const history = useScoreHistory();
  // 選んだ射手の番号。画面の中だけで持ち、保存しない。
  const [chosen, setChosen] = useState<number | undefined>();
  const input = useShotInput({
    distances,
    shots,
    owners,
    chosen,
    setChosen,
    pointer,
    setPointer: keypad.followPointer,
    append,
    history,
  });
  return { pointer, keypad, history, input };
}

// スコアカード画面の状態と操作。状態は窓口が記録(ベースに操作の列を重ねたもの)から導き、`append`は操作を追記して追記の直後の状態を返す。
export function useScorecard({
  roundId,
  screen,
  append,
}: {
  roundId: string;
  screen: RoundScreen;
  append: (operation: SyncOperation) => RoundState;
}) {
  const { leaving } = useRoundProcedures();
  const { state } = screen;
  // 読むだけのラウンドは、入力中でも矢を指さず、設定のダイアログを開かない。
  const inProgress = isRoundInProgress(state) && !state.readOnly;

  const { pointer, keypad, history, input } = useScorecardInput(
    state,
    append,
    inProgress,
  );
  const editing = useDistanceEditing({
    roundId,
    distances: state.distances,
    append,
    discardHistory: history.discardDistance,
  });

  return {
    roundId,
    targetFaces: screen.targetFaces,
    state,
    append,
    initiallyEmpty: screen.initiallyEmpty,
    inProgress,
    pointer,
    keypad,
    history,
    input,
    editing,
    // 完了へ変える操作を積み、一覧へ移る。移った後も保存と送信は続く。
    onComplete: () => leaving.completeRound(roundId),
  };
}

export type ScorecardModel = ReturnType<typeof useScorecard>;
