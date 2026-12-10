import { DISTANCE_LIMITS } from "./limits";
import type { Distance, RoundConfig, Shot } from "./round";
import { type ScoringTargetFace, shotsFitDistance } from "./scoring";

// 構成の検証。どれもサーバーも拒否する条件で、端末が持っている値だけで判定できるため、送る前に同期的に検証する(送信後の非同期の誤りにしない)。

// ラウンドの設定の誤りの種類。required: 未入力。unmarkedDistances: Unmarkedの距離が残っている。
export type RoundConfigError = "required" | "unmarkedDistances";
export type RoundConfigErrors = {
  roundDate?: Extract<RoundConfigError, "required">;
  format?: Extract<RoundConfigError, "unmarkedDistances">;
};

export type RoundConfigValidation =
  | { type: "valid"; config: RoundConfig }
  | { type: "invalid"; errors: RoundConfigErrors };

// Unmarkedはフィールドだけで使えるため、Unmarkedの距離が残るラウンドは、フィールド以外の種別にできない。名前はダイアログで変えないため検証しない。
export function validateRoundConfig(
  draft: RoundConfig,
  hasUnmarkedDistances: boolean,
): RoundConfigValidation {
  const errors: RoundConfigErrors = {};
  if (draft.roundDate === "") {
    errors.roundDate = "required";
  }
  if (draft.format !== "field" && hasUnmarkedDistances) {
    errors.format = "unmarkedDistances";
  }
  if (Object.keys(errors).length > 0) {
    return { type: "invalid", errors };
  }
  return { type: "valid", config: draft };
}

// 射数/エンド・総エンド数は、入力欄を一旦空にできるよう編集中はnullを許容する(距離(m)欄と同じ扱い)。
// number型のまま空文字をNumber("")=0として保持すると、常に「0」が残ってしまい消せなくなる。
export type DistanceDraft = Omit<Distance, "total_ends" | "arrows_per_end"> & {
  total_ends: number | null;
  arrows_per_end: number | null;
};

// 距離の誤りの種類。required: 未入力。notPositiveInteger: 1以上の整数でない。tooLarge: 上限を超える。shotsUnfit: 記録済みの矢が新しい構成に収まらない。
export type DistanceConfigError =
  | "required"
  | "notPositiveInteger"
  | "tooLarge"
  | "shotsUnfit";
export type DistanceConfigErrors = {
  distance?: Extract<
    DistanceConfigError,
    "required" | "notPositiveInteger" | "tooLarge"
  >;
  arrowsPerEnd?: Extract<
    DistanceConfigError,
    "notPositiveInteger" | "tooLarge"
  >;
  totalEnds?: Extract<DistanceConfigError, "notPositiveInteger" | "tooLarge">;
  // 総エンド数と射数/エンドの組が、記録済みの矢に収まらない。
  shotsUnfit?: Extract<DistanceConfigError, "shotsUnfit">;
};

export type DistanceConfigValidation =
  | { type: "valid"; distance: Distance }
  | { type: "invalid"; errors: DistanceConfigErrors };

// 値の範囲の判定。サーバーの規則(1以上の整数で、項目ごとの上限以下)に合わせる。
function rangeError(
  value: number,
  max: number,
): "notPositiveInteger" | "tooLarge" | undefined {
  if (!Number.isInteger(value) || value < 1) return "notPositiveInteger";
  if (value > max) return "tooLarge";
  return undefined;
}

function countError(value: number | null, max: number) {
  return value === null ? "notPositiveInteger" : rangeError(value, max);
}

// Markedは距離(m)が必須で、Unmarkedは未入力でよい。入れた値は、どちらも範囲を判定する。
function distanceError(draft: DistanceDraft) {
  if (draft.distance === null) return draft.is_marked ? "required" : undefined;
  return rangeError(draft.distance, DISTANCE_LIMITS.distance);
}

// `origin`は開いたときの距離で、総エンド数か射数/エンドがこれから変わるときだけ、`shots`(その距離の矢)が新しい構成に収まるかを判定する。的は記録済みの矢がある距離では変えられないため、`origin`の的で判定する。
export function validateDistanceDraft(
  draft: DistanceDraft,
  origin: Distance,
  shots: Shot[],
  targetFaces: ScoringTargetFace[],
): DistanceConfigValidation {
  const { arrows_per_end: arrowsPerEnd, total_ends: totalEnds } = draft;
  const errors: DistanceConfigErrors = {};
  const distance = distanceError(draft);
  if (distance) errors.distance = distance;
  const arrows = countError(arrowsPerEnd, DISTANCE_LIMITS.arrowsPerEnd);
  if (arrows) errors.arrowsPerEnd = arrows;
  const ends = countError(totalEnds, DISTANCE_LIMITS.totalEnds);
  if (ends) errors.totalEnds = ends;
  // 射数/エンド・エンド数を再度判定するのは、nullでないことを型へ伝えるため。
  if (
    Object.keys(errors).length > 0 ||
    arrowsPerEnd === null ||
    totalEnds === null
  ) {
    return { type: "invalid", errors };
  }
  const configChanged =
    totalEnds !== origin.total_ends || arrowsPerEnd !== origin.arrows_per_end;
  if (
    configChanged &&
    !shotsFitDistance(
      {
        id: origin.id,
        total_ends: totalEnds,
        arrows_per_end: arrowsPerEnd,
        target_face_id: origin.target_face_id,
      },
      shots,
      targetFaces,
    )
  ) {
    return { type: "invalid", errors: { shotsUnfit: "shotsUnfit" } };
  }
  return {
    type: "valid",
    distance: { ...draft, arrows_per_end: arrowsPerEnd, total_ends: totalEnds },
  };
}
