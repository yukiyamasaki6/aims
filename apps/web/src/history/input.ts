// 履歴の条件の定義。適用済みの値、フィルターの下書き、保存値、取得の引数の元が、同じ型を使う。
import {
  type BowTypeOption,
  type CategoryOption,
  DISTANCE_LIMITS,
  type FormatOption,
  type WeatherOption,
  type WindOption,
} from "@/rounds";

// 一覧の単位。ラウンド単位は完了したラウンドを、距離単位は完了したラウンドの距離を1件ずつ出す。
export type HistoryUnit = "round" | "distance";

export const HISTORY_SORT_DIRECTIONS = ["asc", "desc"] as const;
export type HistorySortDirection = (typeof HISTORY_SORT_DIRECTIONS)[number];

// 指定する距離の1行。距離(m)と的(null は指定なし)。
export type HistoryDistanceRow = {
  distance: number;
  targetFaceId: string | null;
};

// 並べ替えは、日付の向き(必ず指定)と得点の向き(null は指定なし)。得点の向きがあれば、得点を第1キー、日付を第2キーにする。
// 種別・弓種・区分・天気・風はそれぞれ1つ、期間の両端は YYYY-MM-DD(どれも null は指定なし)。`teamId`は選んだチーム(null は指定なし)、`ownerIds`はチームを選んだときに絞り込む利用者のID(指定なしのときは空)。
// ラウンド構成(`distances`)はラウンド単位のときだけ、距離の指定(`distanceRow`)は距離単位のときだけ使い、表示していない単位の指定も値として残す。
export type HistoryInput = {
  unit: HistoryUnit;
  dateDirection: HistorySortDirection;
  scoreDirection: HistorySortDirection | null;
  format: FormatOption | null;
  bowType: BowTypeOption | null;
  category: CategoryOption | null;
  weather: WeatherOption | null;
  wind: WindOption | null;
  dateFrom: string | null;
  dateTo: string | null;
  distances: HistoryDistanceRow[];
  distanceRow: HistoryDistanceRow | null;
  teamId: string | null;
  ownerIds: string[];
};

export const DEFAULT_HISTORY_INPUT: HistoryInput = {
  unit: "round",
  dateDirection: "desc",
  scoreDirection: null,
  format: null,
  bowType: null,
  category: null,
  weather: null,
  wind: null,
  dateFrom: null,
  dateTo: null,
  distances: [],
  distanceRow: null,
  teamId: null,
  ownerIds: [],
};

// 検索で見つかったエラー。開始日が終了日より後であることと、チームを選んだのに利用者が0人であること。
export type HistoryInputErrors = {
  dateOrder: boolean;
  ownersEmpty: boolean;
};

export const NO_HISTORY_INPUT_ERRORS: HistoryInputErrors = {
  dateOrder: false,
  ownersEmpty: false,
};

// 検索する下書きのエラー。距離は距離のダイアログの確定で検証済みのため、ここでは見ない。
export function historyInputErrorsOf(input: HistoryInput): HistoryInputErrors {
  return {
    dateOrder:
      input.dateFrom !== null &&
      input.dateTo !== null &&
      input.dateFrom > input.dateTo,
    ownersEmpty: input.teamId !== null && input.ownerIds.length === 0,
  };
}

// 距離のダイアログの下書き。距離(m)は入力途中の文字。
export type HistoryDistanceDraft = {
  distance: string;
  targetFaceId: string | null;
};

export function historyDistanceDraftOf(
  row: HistoryDistanceRow | null,
): HistoryDistanceDraft {
  return row === null
    ? { distance: "", targetFaceId: null }
    : { distance: String(row.distance), targetFaceId: row.targetFaceId };
}

// 距離のダイアログの下書きを検証する。距離(m)は前後の空白を除いた10進の数字で、1〜上限の整数。不正なら null。
export function historyDistanceRowOf(
  draft: HistoryDistanceDraft,
): HistoryDistanceRow | null {
  const text = draft.distance.trim();
  if (!/^[0-9]+$/.test(text)) return null;
  const distance = Number(text);
  if (distance < 1 || distance > DISTANCE_LIMITS.distance) return null;
  return { distance, targetFaceId: draft.targetFaceId };
}
