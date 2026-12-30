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

// 空の最初のマス(距離の並び順、エンドの昇順、マスの番号順)。小計入力の距離はマスを持たないので飛ばす。全てのマスが埋まっていればnull。
// `distances`は並び順、`shots`は生きている矢とする。
export function firstEmptyCell(
  distances: readonly Distance[],
  shots: readonly Shot[],
): Pointer {
  for (const distance of distances) {
    if (distance.mode === "total") continue;
    for (let end = 1; end <= distance.total_ends; end++) {
      for (let n = 1; n <= distance.arrows_per_end; n++) {
        const cell = {
          distanceId: distance.id,
          endNumber: end,
          shotNumber: n,
        };
        if (!shotAt(shots, cell)) return cell;
      }
    }
  }
  return null;
}

// 同じ距離の中で、番号順(エンド、マス)に隣のマス。`step`が1なら次、-1なら前。距離の端を越えるときはnull。
export function adjacentCell(
  distances: readonly Distance[],
  cell: ShotCell,
  step: 1 | -1,
): Pointer {
  const distance = distances.find((d) => d.id === cell.distanceId);
  if (!distance) return null;
  const perEnd = distance.arrows_per_end;
  const index = (cell.endNumber - 1) * perEnd + cell.shotNumber - 1 + step;
  if (index < 0 || index >= distance.total_ends * perEnd) return null;
  return {
    distanceId: distance.id,
    endNumber: Math.floor(index / perEnd) + 1,
    shotNumber: (index % perEnd) + 1,
  };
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
