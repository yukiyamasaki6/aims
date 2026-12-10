import type { HistoryEntry, ShotState } from "./score-history";
import type { RoundOwner, Shot } from "./scorecard-types";
import { cellOfShot, type ShotCell, shotAt } from "./shot-cell";
import type { SyncOperation } from "./sync-events";

// 選択している射手の番号。選んだ番号、無ければ操作する利用者が所有者として持つ番号、どちらも無ければ1(既定値)。
export function selectedShooterNumber(
  owners: readonly RoundOwner[],
  userId: string | null,
  chosen: number | undefined,
): number {
  const own = owners.find((o) => o.user_id === userId);
  return chosen ?? own?.shooter_number ?? 1;
}

// 画面がマスへ書くときに指定する射手の番号。矢のあるマスはその矢の番号、空のマス(取り消したマスを含む)は選択している番号である。
export function shooterNumberFor(
  round: { owners: readonly RoundOwner[]; shots: Shot[] },
  cell: ShotCell,
  userId: string | null,
  chosen: number | undefined,
): number {
  const shot = shotAt(round.shots, cell);
  if (shot) return shot.shooter_number;
  return selectedShooterNumber(round.owners, userId, chosen);
}

// 記録済みの矢の状態。
function aliveStateOf(shot: Shot): Extract<ShotState, { alive: true }> {
  return {
    alive: true,
    scoreStr: shot.score_str,
    scoreInt: shot.score_int,
    shooterNumber: shot.shooter_number,
  };
}

// 点数を書く1件。指しているマスに矢があれば直し、無ければ記録する。
export function scoreHistoryEntry(
  shots: Shot[],
  cell: ShotCell,
  score: { scoreStr: string; scoreInt: number; shooterNumber: number },
): HistoryEntry {
  const shot = shotAt(shots, cell);
  return {
    ...cell,
    before: shot ? aliveStateOf(shot) : { alive: false },
    after: { alive: true, ...score },
  };
}

// 記録済みのマスの矢を、点数を変えずに別の射手の矢にする1件。
export function reassignHistoryEntry(
  shot: Shot,
  shooterNumber: number,
): HistoryEntry {
  const before = aliveStateOf(shot);
  return { ...cellOfShot(shot), before, after: { ...before, shooterNumber } };
}

// 記録済みのマスを消す1件。戻すときに同じ点数と射手で復活させるため、前の状態を持つ。
export function clearHistoryEntry(shot: Shot): HistoryEntry {
  return {
    ...cellOfShot(shot),
    before: aliveStateOf(shot),
    after: { alive: false },
  };
}

// マスを状態`state`にする操作。生きている状態は射手を指定した記録、消えた状態はクリアである。
// 距離の作成との順序は、送信器がラウンドの操作を列の順に1要求ずつ送ることで保つ。
export function buildShotOperation(
  entry: Pick<HistoryEntry, "distanceId" | "endNumber" | "shotNumber">,
  state: ShotState,
  eventId: string,
): SyncOperation {
  const { distanceId, endNumber, shotNumber } = entry;
  if (state.alive) {
    return {
      type: "shot.recorded",
      eventId,
      distanceId,
      endNumber,
      shotNumber,
      scoreStr: state.scoreStr,
      scoreInt: state.scoreInt,
      shooterNumber: state.shooterNumber,
    };
  }
  return { type: "shot.cleared", eventId, distanceId, endNumber, shotNumber };
}

// 戻る・やり直しでマスを`state`にする操作と、その後に指すマス(戻したマス)。
// 他の端末が後で同じマスへ書いた矢も、確定の順の後勝ちで上書きする。
export function replayHistoryEntry(
  entry: HistoryEntry,
  state: ShotState,
  eventId: string,
): { operation: SyncOperation; pointer: ShotCell } {
  return {
    operation: buildShotOperation(entry, state, eventId),
    pointer: {
      distanceId: entry.distanceId,
      endNumber: entry.endNumber,
      shotNumber: entry.shotNumber,
    },
  };
}
