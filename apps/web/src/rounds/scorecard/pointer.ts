// 指しているマス(次に指すマス)の判断。画面の寿命の状態だけに関わる。
import {
  type Distance,
  type RoundMode,
  type Shot,
  type ShotCell,
  shotAt,
} from "../rules";

// 指しているマス。何も指していないときはnull。
export type Pointer = ShotCell | null;

// エンドの`fromNumber`以降の、空の最初のマス。
function emptyCellInEnd(
  distance: Distance,
  shots: readonly Shot[],
  endNumber: number,
  fromNumber: number,
): ShotCell | null {
  for (let n = fromNumber; n <= distance.arrows_per_end; n++) {
    const cell = { distanceId: distance.id, endNumber, shotNumber: n };
    if (!shotAt(shots, cell)) return cell;
  }
  return null;
}

// 距離の中で、`fromEnd`のエンド以降の、空の最初のマス(エンドの昇順、マスの番号順)。無ければnull。
function emptyCellFrom(
  distance: Distance,
  shots: readonly Shot[],
  fromEnd: number,
): ShotCell | null {
  for (let end = fromEnd; end <= distance.total_ends; end++) {
    const cell = emptyCellInEnd(distance, shots, end, 1);
    if (cell) return cell;
  }
  return null;
}

// 空の最初のマス(距離の並び順、エンドの昇順、マスの番号順)。小計入力の距離はマスを持たないので飛ばす。全てのマスが埋まっていればnull。
// `distances`は並び順、`shots`は生きている矢とする。
export function firstEmptyCell(
  distances: readonly Distance[],
  shots: readonly Shot[],
): Pointer {
  for (const distance of distances) {
    if (distance.mode === "total") continue;
    const cell = emptyCellFrom(distance, shots, 1);
    if (cell) return cell;
  }
  return null;
}

// 点数を書いた後に指すマス。記録済みのマスを直したときは、そのマスのまま。
// 空のマスへ書いたときは、同じエンドの後ろの最初の空のマス、無ければ同じ距離の後ろのエンドの最初の空のマス、無ければnull(距離をまたがない)。
// 書いたマスより前の空のマスへは戻らない。`shots`は書いた矢を含む。
export function pointerAfterScore(
  distances: readonly Distance[],
  shots: readonly Shot[],
  written: ShotCell,
  wasEmpty: boolean,
): Pointer {
  if (!wasEmpty) return written;
  const distance = distances.find((d) => d.id === written.distanceId);
  if (!distance) return null;
  return (
    emptyCellInEnd(
      distance,
      shots,
      written.endNumber,
      written.shotNumber + 1,
    ) ?? emptyCellFrom(distance, shots, written.endNumber + 1)
  );
}

// 指しているマスを、いまの構成に合わせる。他の端末の矢の変化では動かさない。
// 距離が無い、小計入力の距離になった、またはマスが距離の範囲(エンド数・射数/エンド)の外になったら何も指さない。
export function reconcilePointer(
  distances: readonly Distance[],
  pointer: Pointer,
): Pointer {
  if (pointer === null) return null;
  const distance = distances.find((d) => d.id === pointer.distanceId);
  if (
    !distance ||
    distance.mode === "total" ||
    pointer.endNumber > distance.total_ends ||
    pointer.shotNumber > distance.arrows_per_end
  ) {
    return null;
  }
  return pointer;
}

// 入力を完了にする前の確認の種類。noRecords: 距離が無い。unfilledCells: 未入力のマスか、小計を入力していない小計入力の距離がある。全てが埋まっていればnull(確認しない)。
// 近射は距離を持たないので、確認しない。
export type CompletionConfirmation = "noRecords" | "unfilledCells";

export function completionConfirmation(
  mode: RoundMode,
  distances: readonly Distance[],
  shots: readonly Shot[],
): CompletionConfirmation | null {
  if (mode === "blank_bale") return null;
  if (distances.length === 0) return "noRecords";
  if (
    firstEmptyCell(distances, shots) !== null ||
    distances.some((d) => d.mode === "total" && d.total === null)
  ) {
    return "unfilledCells";
  }
  return null;
}
