import { ARROW_COUNT_MAX, DISTANCE_LIMITS } from "./limits";
import type { Distance, RoundSettings, Shot } from "./round";
import { distanceTotalLimit, type ScoringTargetFace } from "./scoring";

// 構成の検証。どれもサーバーも拒否する条件で、端末が持っている値だけで判定できるため、送る前に同期的に検証する(送信後の非同期の誤りにしない)。

// ラウンドの設定の誤りの種類。required: 未入力。unmarkedDistances: Unmarkedの距離が残っている。
type RoundConfigError = "required" | "unmarkedDistances";
export type RoundConfigErrors = {
  roundDate?: Extract<RoundConfigError, "required">;
  format?: Extract<RoundConfigError, "unmarkedDistances">;
};

export type RoundConfigValidation =
  | { type: "valid"; config: RoundSettings }
  | { type: "invalid"; errors: RoundConfigErrors };

// Unmarkedはフィールドだけで使えるため、Unmarkedの距離が残るラウンドは、フィールド以外の種別にできない。
export function validateRoundConfig(
  draft: RoundSettings,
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

// 距離の誤りの種類。required: 未入力。notPositiveInteger: 1以上の整数でない。tooLarge: 上限を超える。shotsUnfit: 記録済みの矢が新しい構成に収まらない。totalUnfit: 入力済みの小計が新しい構成の上限を超える。
type DistanceConfigError =
  | "required"
  | "notPositiveInteger"
  | "tooLarge"
  | "shotsUnfit"
  | "totalUnfit";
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
  // 総エンド数と射数/エンドの組の上限を、入力済みの小計が超える。
  totalUnfit?: Extract<DistanceConfigError, "totalUnfit">;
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

// `shots`(その距離の矢)が、新しい総エンド数と射数/エンドのマスに収まるかと、入力済みの小計(`draft.total`)が新しい構成の上限以下かも判定する(サーバーの`update_distance`が構成の変更を効かせない条件)。
// 記録済みの矢か小計がある距離は的を変えられず、記録済みの矢の点数はその的にあるので、矢はマスの範囲だけを見る。構成を変えない保存では、記録は必ず収まる。
export function validateDistanceDraft(
  draft: DistanceDraft,
  shots: readonly Pick<Shot, "end_number" | "shot_number">[],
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
  if (
    shots.some(
      (shot) => shot.end_number > totalEnds || shot.shot_number > arrowsPerEnd,
    )
  ) {
    return { type: "invalid", errors: { shotsUnfit: "shotsUnfit" } };
  }
  const limit = distanceTotalLimit(
    { ...draft, total_ends: totalEnds, arrows_per_end: arrowsPerEnd },
    targetFaces,
  );
  if (draft.total !== null && limit !== null && draft.total > limit) {
    return { type: "invalid", errors: { totalUnfit: "totalUnfit" } };
  }
  return {
    type: "valid",
    distance: { ...draft, arrows_per_end: arrowsPerEnd, total_ends: totalEnds },
  };
}

// 欄に直接打つ数(小計、近射の射数)の検証の結果。誤りの種類は、notNonNegativeInteger: 空か、0以上の整数でない。tooLarge: 上限(`max`)を超える。
export type CountInputValidation =
  | { type: "valid"; value: number }
  | { type: "invalid"; error: "notNonNegativeInteger" }
  | { type: "invalid"; error: "tooLarge"; max: number };

// 欄に打った文字列を、0以上で`max`以下の整数として検証する。サーバーも同じ範囲を裁定する。`max`がnullなら上限を判定しない(サーバーに委ねる)。
// 欄は文字の入力欄なので、前後の空白を除いて数字だけの並びを整数とする(空、符号、小数点、指数の表記は整数でない)。
function validateCountInput(
  raw: string,
  max: number | null,
): CountInputValidation {
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    return { type: "invalid", error: "notNonNegativeInteger" };
  }
  const value = Number(trimmed);
  if (max !== null && value > max) {
    return { type: "invalid", error: "tooLarge", max };
  }
  return { type: "valid", value };
}

// 小計の欄の値の検証。上限は距離の構成と的で決まる(的のリングが手元に無ければ判定しない)。
export function validateTotalInput(
  raw: string,
  distance: Pick<Distance, "total_ends" | "arrows_per_end" | "target_face_id">,
  targetFaces: ScoringTargetFace[],
): CountInputValidation {
  return validateCountInput(raw, distanceTotalLimit(distance, targetFaces));
}

// 近射の射数の欄の値の検証。空(空白だけを含む)は0として扱う。
export function validateArrowCountInput(raw: string): CountInputValidation {
  return validateCountInput(raw.trim() === "" ? "0" : raw, ARROW_COUNT_MAX);
}
