import {
  DEFAULT_HISTORY_CONDITION,
  type HistoryCondition,
  type HistoryInput,
} from "./history-view-state";
import { formatCardDate } from "./round-date";

// 点数一覧の上のタグの種類。並びはフィルターのパネルの上からの順である。`dates`は開始日と終了日、`scores`は最低点と最高点を、1つにまとめる。
const HISTORY_TAG_KINDS = [
  "unit",
  "owners",
  "dates",
  "dateDirection",
  "scores",
  "scoreDirection",
  "format",
  "bowType",
  "distances",
  "distanceRow",
] as const;
export type HistoryTagKind = (typeof HISTORY_TAG_KINDS)[number];

// 条件のうち、その種類が既定でないか。
function isTagged(condition: HistoryCondition, kind: HistoryTagKind): boolean {
  if (kind === "owners") return condition.teamId !== null;
  if (kind === "distances") return condition.distances.length > 0;
  if (kind === "dates") {
    return condition.dateFrom !== null || condition.dateTo !== null;
  }
  if (kind === "scores") {
    return condition.scoreMin !== null || condition.scoreMax !== null;
  }
  return condition[kind] !== DEFAULT_HISTORY_CONDITION[kind];
}

export function historyTagKindsOf(
  condition: HistoryCondition,
): HistoryTagKind[] {
  return HISTORY_TAG_KINDS.filter((kind) => isTagged(condition, kind));
}

// 期間のタグの日付の表し方。開始日と終了日が同じ日なら1日、そうでなければ両端で、指定のない側は空にする。両端が同じ年なら、終了側は年を省く。
export function historyTagDatesOf({
  dateFrom,
  dateTo,
}: Pick<HistoryCondition, "dateFrom" | "dateTo">):
  | { day: string }
  | { from: string; to: string } {
  if (dateFrom !== null && dateFrom === dateTo) {
    return { day: formatCardDate(dateFrom) };
  }
  const from = dateFrom === null ? "" : formatCardDate(dateFrom);
  const to = dateTo === null ? "" : formatCardDate(dateTo);
  const sameYear = dateFrom?.slice(0, 4) === dateTo?.slice(0, 4);
  return { from, to: sameYear ? to.slice("YYYY/".length) : to };
}

// タグを1つ外した入力値。その種類の項目だけを既定に戻す。得点の範囲は、表示中の単位のものを戻す。
export function historyInputWithout(
  input: HistoryInput,
  kind: HistoryTagKind,
): HistoryInput {
  switch (kind) {
    case "owners":
      return { ...input, teamId: null, ownerIds: [] };
    case "dates":
      return { ...input, dateFrom: null, dateTo: null };
    case "scores":
      return input.unit === "distance"
        ? { ...input, distanceScoreMin: null, distanceScoreMax: null }
        : { ...input, scoreMin: null, scoreMax: null };
    case "distances":
      return { ...input, distances: [] };
    default:
      return { ...input, [kind]: DEFAULT_HISTORY_CONDITION[kind] };
  }
}
