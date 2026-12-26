// 履歴の一覧の値。取得した1ページの写し方、ページの連結、端末の記録による除外、戻りの印。
import type { Json, Tables } from "@/database-types";
import type {
  CategoryOption,
  DistanceListItem,
  RoundListItem,
  RoundMode,
  WeatherOption,
  WindOption,
} from "@/rounds";
import {
  ROUNDS_HISTORY_RETURN_PARAM,
  ROUNDS_HISTORY_RETURN_VALUE,
} from "@/routes";

// 1ページの件数。
export const HISTORY_PAGE_SIZE = 50;

// 続きの位置。履歴の関数が返した最後の行の並びの値で、端末は中身を読まずに、続きの取得でそのまま送り返す。続きが無ければnull。
export type HistoryPageCursor = Json;

// 履歴の関数(rounds_list)が返す1件。行の列は生成型(rounds、distances)から導き、合計点と距離ごとの小計、所有者か、所有者の名前だけを足す。`mode`・`category`・`weather`・`wind`だけ、生成型が`string`のため種類・区分・天気・風の型で絞る。近射の合計点は0で返る。
type ServerRoundSummary = Pick<
  Tables<"rounds">,
  "id" | "name" | "date" | "format" | "bow_type" | "arrow_count"
> & {
  mode: RoundMode;
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  total: number;
  distances: (Pick<Tables<"distances">, "distance" | "is_marked"> & {
    total: number;
  })[];
  owned: boolean;
  owner_names: string[];
};

// 距離単位の履歴の関数(distances_list)が返す1件。距離のID、属するラウンドのID・名前・実施日・種別・弓種・区分・天気・風、距離、無印か、小計、所有者の名前。行の列は生成型から導き、小計と所有者の名前だけを足す。
type ServerDistanceSummary = Pick<
  Tables<"distances">,
  "id" | "round_id" | "distance" | "is_marked"
> &
  Pick<Tables<"rounds">, "name" | "date" | "format" | "bow_type"> & {
    category: CategoryOption;
    weather: WeatherOption | null;
    wind: WindOption | null;
    total: number;
    owner_names: string[];
  };

// 履歴の関数が返す1ページ。単位がラウンドなら`rounds`、距離なら`distances`を持つ。
export type ServerHistoryPage =
  | { rounds: ServerRoundSummary[]; after: HistoryPageCursor | null }
  | { distances: ServerDistanceSummary[]; after: HistoryPageCursor | null };

// 履歴の1件。ラウンド単位はラウンド、距離単位は距離。
export type HistoryListItem = RoundListItem | DistanceListItem;

export function isDistanceListItem(
  item: HistoryListItem,
): item is DistanceListItem {
  return "roundId" in item;
}

// 項目が属するラウンドのID。端末の除外はこのIDで行う。
function roundIdOfItem(item: HistoryListItem): string {
  return isDistanceListItem(item) ? item.roundId : item.id;
}

// 一覧の材料。サーバーが返した順の項目(端末の記録を重ねていない)、続きの位置(続きが無ければnull)、読み始めた時点の変更の受け付けの数。
export type HistoryPage = {
  items: HistoryListItem[];
  after: HistoryPageCursor | null;
  acceptedAt: number;
};

function roundListItemOf(summary: ServerRoundSummary): RoundListItem {
  return {
    id: summary.id,
    name: summary.name,
    roundDate: summary.date,
    format: summary.format,
    bowType: summary.bow_type,
    category: summary.category,
    weather: summary.weather,
    wind: summary.wind,
    mode: summary.mode,
    arrowCount: summary.arrow_count,
    total: summary.total,
    distances: summary.distances.map((d) => ({
      distance: d.distance,
      isMarked: d.is_marked,
      total: d.total,
    })),
    owned: summary.owned,
    // 所有者が2人以上のラウンドの所有者は、全員が名前を決めている(コードの発行・参加には名前が必要で、名前は消せない)ため、名前の数で判定する。
    deletable: summary.owned && summary.owner_names.length <= 1,
    ownerNames: summary.owner_names,
  };
}

function distanceListItemOf(summary: ServerDistanceSummary): DistanceListItem {
  return {
    id: summary.id,
    roundId: summary.round_id,
    name: summary.name,
    roundDate: summary.date,
    format: summary.format,
    bowType: summary.bow_type,
    category: summary.category,
    weather: summary.weather,
    wind: summary.wind,
    distance: summary.distance,
    isMarked: summary.is_marked,
    total: summary.total,
    ownerNames: summary.owner_names,
  };
}

// 履歴の関数が返した1ページを、材料の1ページにする。
export function historyPageOf(
  page: ServerHistoryPage,
  acceptedAt: number,
): HistoryPage {
  const items =
    "distances" in page
      ? page.distances.map(distanceListItemOf)
      : page.rounds.map(roundListItemOf);
  return { items, after: page.after, acceptedAt };
}

// 取得済みの一覧に次のページを連結する。IDが重なる項目は先の方を残す(他の端末での変更で境界がずれても、同じ行を2回出さない)。続きの位置は次のページのものにする。受け付けの数は、先のページより後の受け付けを見落とさないよう、先の方を残す。
export function appendHistoryPage(
  current: HistoryPage,
  next: HistoryPage,
): HistoryPage {
  const seen = new Set(current.items.map((item) => item.id));
  return {
    items: [
      ...current.items,
      ...next.items.filter((item) => !seen.has(item.id)),
    ],
    after: next.after,
    acceptedAt: current.acceptedAt,
  };
}

// 端末の一覧(`rounds`の`useLocalList`の値)のうち、除外に使う部分。
type LocalExclusion = {
  inProgress: readonly { id: string }[];
  deleted: ReadonlySet<string>;
};

// 履歴に出す項目。取得した項目から、端末で入力中のラウンドと、このタブで削除したラウンドを、項目が属するラウンドのIDで除く。
// 条件は取得でサーバーが適用済みで、ここでは並べ直さない。
export function visibleItemsOf(
  items: readonly HistoryListItem[],
  local: LocalExclusion,
): HistoryListItem[] {
  const inProgress = new Set(local.inProgress.map((round) => round.id));
  return items.filter((item) => {
    const roundId = roundIdOfItem(item);
    return !(inProgress.has(roundId) || local.deleted.has(roundId));
  });
}

// 履歴のURLの検索部に戻りの印があるか。印があれば「戻った」、無ければ「開いた」。
export function isHistoryReturn(search: string): boolean {
  return (
    new URLSearchParams(search).get(ROUNDS_HISTORY_RETURN_PARAM) ===
    ROUNDS_HISTORY_RETURN_VALUE
  );
}
