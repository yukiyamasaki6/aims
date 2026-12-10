import type { RoundState } from "../domain/round-tables";
import type { HistoryEntry } from "../domain/score-history";
import type { Distance, RoundOwner, Shot } from "../domain/scorecard-types";
import { shotAt } from "../domain/shot-cell";
import {
  buildShotOperation,
  clearHistoryEntry,
  reassignHistoryEntry,
  replayHistoryEntry,
  scoreHistoryEntry,
  selectedShooterNumber,
  shooterNumberFor,
} from "../domain/shot-operations";
import { type Pointer, pointerAfterScore } from "../domain/shot-pointer";
import type { SyncOperation } from "../domain/sync-events";
import { useRoundProcedures } from "./rounds-context";
import type { ScoreHistory } from "./use-score-history";

type ShotInputContext = {
  distances: Distance[];
  shots: Shot[];
  owners: RoundOwner[];
  userId: string | null;
  // 選んだ射手の番号。選んでいなければundefined(既定値は`selectedShooterNumber`)。
  chosen: number | undefined;
  setChosen: (shooterNumber: number) => void;
  pointer: Pointer;
  setPointer: (pointer: Pointer) => void;
  append: (operation: SyncOperation) => RoundState;
  history: ScoreHistory;
  newId: () => string;
};

function scoreShot(ctx: ShotInputContext, scoreStr: string, scoreInt: number) {
  const { pointer, distances, shots } = ctx;
  if (!pointer) return;
  const shooterNumber = shooterNumberFor(ctx, pointer, ctx.userId, ctx.chosen);
  // 指しているマスの距離と範囲は、reconcilePointerが常に保証する。
  const entry = scoreHistoryEntry(shots, pointer, {
    scoreStr,
    scoreInt,
    shooterNumber,
  });
  const operation = buildShotOperation(entry, entry.after, ctx.newId());
  // 次に指すマスは、追記の結果の画面の状態から決める。規則で効かない操作は、画面と同じく反映されない。
  const state = ctx.append(operation);
  ctx.history.recordHistory(entry);
  ctx.setPointer(
    pointerAfterScore(distances, state.shots, pointer, !entry.before.alive),
  );
}

// クリアのキーは記録済みのマスを指すときだけ有効で、指していないときは何もしない。
function clearShot(ctx: ShotInputContext) {
  const { pointer, shots } = ctx;
  const shot = pointer ? shotAt(shots, pointer) : undefined;
  if (!shot) return;

  const entry = clearHistoryEntry(shot);
  ctx.append(buildShotOperation(entry, entry.after, ctx.newId()));
  ctx.history.recordHistory(entry);
}

// 戻した・やり直したマスを指し、何が変わったか見えるようにする。矢のあるマスなら、選択をそのマスの番号にする。
function replay(ctx: ShotInputContext, entry: HistoryEntry, forward: boolean) {
  const state = forward ? entry.after : entry.before;
  const result = replayHistoryEntry(entry, state, ctx.newId());
  ctx.append(result.operation);
  ctx.setPointer(result.pointer);
  if (state.alive) ctx.setChosen(state.shooterNumber);
}

// マスを選ぶ。矢のあるマスなら、選択をそのマスの番号にする。空のマスでは選択を変えない。
function selectCell(ctx: ShotInputContext, cell: NonNullable<Pointer>) {
  ctx.setPointer(cell);
  const shot = shotAt(ctx.shots, cell);
  if (shot) ctx.setChosen(shot.shooter_number);
}

// 選択の射手を変える。矢のあるマスを指していて射手が違うときは、点数を変えずにそのマスの矢を選んだ射手の矢にする(通常の記録として積み、戻す・進むの対象にする)。矢の無いマスでは書き込まず、次に記録する矢の射手が変わるだけである。
function changeShooter(ctx: ShotInputContext, shooterNumber: number) {
  ctx.setChosen(shooterNumber);
  const shot = ctx.pointer ? shotAt(ctx.shots, ctx.pointer) : undefined;
  if (!shot || shot.shooter_number === shooterNumber) return;
  const entry = reassignHistoryEntry(shot, shooterNumber);
  ctx.append(buildShotOperation(entry, entry.after, ctx.newId()));
  ctx.history.recordHistory(entry);
}

// テンキーとマスの操作。
export function useShotInput({
  distances,
  shots,
  owners,
  chosen,
  setChosen,
  pointer,
  setPointer,
  append,
  history,
}: Omit<ShotInputContext, "newId" | "userId">) {
  const { ids, recordUserId } = useRoundProcedures();
  const ctx: ShotInputContext = {
    distances,
    shots,
    owners,
    userId: recordUserId(),
    chosen,
    setChosen,
    pointer,
    setPointer,
    append,
    history,
    newId: () => ids.next(),
  };
  // 指しているマスの矢。何も指していない(テンキーの格納中)ときと、空のマスでは無い。
  const pointedShot = pointer ? shotAt(shots, pointer) : undefined;
  // 指しているマスに書く射手の番号。矢のあるマスはその矢の番号、空のマスと何も指していないときは選択している番号である(格納の間に選択欄が変わらない)。
  const currentShooter =
    pointedShot?.shooter_number ??
    selectedShooterNumber(owners, ctx.userId, chosen);

  return {
    owners,
    currentShooter,
    // クリアは、指しているマスに矢があるときだけ使える。
    clearable: pointedShot !== undefined,
    handleScore: (scoreStr: string, scoreInt: number) =>
      scoreShot(ctx, scoreStr, scoreInt),
    handleClear: () => clearShot(ctx),
    handleUndo: () => replay(ctx, history.undo(), false),
    handleRedo: () => replay(ctx, history.redo(), true),
    handleShooterChange: (shooterNumber: number) =>
      changeShooter(ctx, shooterNumber),
    selectCell: (cell: NonNullable<Pointer>) => selectCell(ctx, cell),
  };
}

export type ShotInput = ReturnType<typeof useShotInput>;
