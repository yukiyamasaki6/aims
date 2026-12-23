// 一覧の上に並べる、適用中の条件のタグ。
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";

// タグの種類。並びはフィルターのパネルの上からの順である。`dates`は開始日と終了日を1つにまとめる。
const HISTORY_TAG_KINDS = [
  "unit",
  "dateDirection",
  "scoreDirection",
  "owners",
  "dates",
  "format",
  "bowType",
  "category",
  "weather",
  "wind",
  "distances",
  "distanceRow",
] as const;
export type HistoryTagKind = (typeof HISTORY_TAG_KINDS)[number];

// 条件のうち、その種類が既定でないか。ラウンド構成はラウンド単位のとき、距離の指定は距離単位のときだけ数える。
function isTagged(input: HistoryInput, kind: HistoryTagKind): boolean {
  switch (kind) {
    case "owners":
      return input.teamId !== null;
    case "dates":
      return input.dateFrom !== null || input.dateTo !== null;
    case "distances":
      return input.unit === "round" && input.distances.length > 0;
    case "distanceRow":
      return input.unit === "distance" && input.distanceRow !== null;
    default:
      return input[kind] !== DEFAULT_HISTORY_INPUT[kind];
  }
}

export function historyTagKindsOf(input: HistoryInput): HistoryTagKind[] {
  return HISTORY_TAG_KINDS.filter((kind) => isTagged(input, kind));
}

// タグを1つ外した条件。その種類の項目だけを既定に戻す。
export function historyInputWithout(
  input: HistoryInput,
  kind: HistoryTagKind,
): HistoryInput {
  switch (kind) {
    case "owners":
      return { ...input, teamId: null, ownerIds: [] };
    case "dates":
      return { ...input, dateFrom: null, dateTo: null };
    default:
      return { ...input, [kind]: DEFAULT_HISTORY_INPUT[kind] };
  }
}
