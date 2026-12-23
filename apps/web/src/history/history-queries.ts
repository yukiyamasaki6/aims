// 履歴の一覧と出力のサーバーの関数の呼び出し。一覧とCSVは、同じ条件の値から、同じ関数(`commonArgsOf`)で引数を作る。
// 条件の適用(絞り込み、並び、合計点・小計)、読める範囲、ページの切り出しは、関数がサーバーで行う。
import type { Json } from "@/database-types";
import {
  type DatabaseGateway,
  type DbSchemaOf,
  type FunctionsOf,
  failureOfResponses,
  type QueryOutcome,
} from "@/server";
import type { RoundExportPage } from "./csv";
import type { HistoryDistanceRow, HistoryInput } from "./input";
import {
  HISTORY_PAGE_SIZE,
  type HistoryPageCursor,
  type ServerHistoryPage,
} from "./list";

type Functions = FunctionsOf<"history">;

// SQLは、条件の引数(種別・弓種・区分・天気・風・得点の向き・期間・距離)と`Position`の引数にnullを受け付けるが、生成した型は値の型だけで出す。
// `Position`は、一覧では続きの位置(nullは先頭のページ)、出力では受け取る項目のID(nullは初回)である。`Distances`は、距離の条件の引数である。
type NullableArgs<
  F extends { Args: object },
  Position extends object,
  Distances extends object,
> = Omit<F, "Args"> & {
  Args: Omit<
    F["Args"],
    | "p_format"
    | "p_bow_type"
    | "p_category"
    | "p_weather"
    | "p_wind"
    | "p_score_direction"
    | "p_date_from"
    | "p_date_to"
    | keyof Position
    | keyof Distances
  > & {
    p_score_direction: string | null;
    p_format: string | null;
    p_bow_type: string | null;
    p_category: string | null;
    p_weather: string | null;
    p_wind: string | null;
    p_date_from: string | null;
    p_date_to: string | null;
  } & Position &
    Distances;
};

type ListPosition = { p_after: Json | null };
type ExportPosition = { p_ids: string[] | null };
type RoundDistances = { p_distances: Json | null };
type DistanceRow = { p_distance: Json | null };

type HistoryFunctions = {
  rounds_list: NullableArgs<
    Functions["rounds_list"],
    ListPosition,
    RoundDistances
  >;
  distances_list: NullableArgs<
    Functions["distances_list"],
    ListPosition,
    DistanceRow
  >;
  rounds_export: NullableArgs<
    Functions["rounds_export"],
    ExportPosition,
    RoundDistances
  >;
};

// 履歴が使う接続。`createDatabase<"history">()`の接続をそのまま渡せる。
export type HistoryDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"history", HistoryFunctions>>,
  "rpc"
>;

// 距離の行の引数の形(distance、target_face_id)。
function distanceRowArgOf(row: HistoryDistanceRow) {
  return { distance: row.distance, target_face_id: row.targetFaceId };
}

// 単位によらない条件の引数。一覧と出力で共有する。指定の無い条件はnullで送る。
// 利用者は、チームを選んでいないときは自分だけ、選んでいるときは選んだ利用者を送る。
function commonArgsOf(input: HistoryInput, userId: string) {
  return {
    p_owner_ids: input.teamId === null ? [userId] : input.ownerIds,
    p_date_direction: input.dateDirection,
    p_score_direction: input.scoreDirection,
    p_format: input.format,
    p_bow_type: input.bowType,
    p_category: input.category,
    p_weather: input.weather,
    p_wind: input.wind,
    p_date_from: input.dateFrom,
    p_date_to: input.dateTo,
  };
}

// ラウンド構成の引数。行が無ければnull(構成で絞らない)。
function distancesArgOf(input: HistoryInput) {
  return input.distances.length === 0
    ? null
    : input.distances.map(distanceRowArgOf);
}

export function createHistoryQueries(database: HistoryDatabase) {
  return {
    // 一覧の1ページ。ラウンド単位はrounds_list、距離単位はdistances_list。関数は呼び出し元の読める完了したラウンドを返す。
    // ラウンド構成はラウンド単位のときだけ、距離の指定は距離単位のときだけ渡す。
    async page(request: {
      input: HistoryInput;
      userId: string;
      after: HistoryPageCursor | null;
    }): Promise<QueryOutcome<ServerHistoryPage>> {
      const { input } = request;
      const args = {
        ...commonArgsOf(input, request.userId),
        p_after: request.after,
        p_limit: HISTORY_PAGE_SIZE,
      };
      const response =
        input.unit === "distance"
          ? await database.rpc("distances_list", {
              ...args,
              p_distance:
                input.distanceRow === null
                  ? null
                  : distanceRowArgOf(input.distanceRow),
            })
          : await database.rpc("rounds_list", {
              ...args,
              p_distances: distancesArgOf(input),
            });
      return (
        failureOfResponses([response]) ?? {
          status: "ok",
          data: response.data as ServerHistoryPage,
        }
      );
    },
    // 出力の1回分。出力は常にラウンド単位で、距離単位の表示中は共通の条件だけで選ぶ(ラウンド構成も距離の指定も送らない。得点順はラウンドの合計点に適用する)。
    async exportPage(request: {
      input: HistoryInput;
      userId: string;
      ids: readonly string[] | null;
      size: number;
    }): Promise<QueryOutcome<RoundExportPage>> {
      const { input, ids } = request;
      const response = await database.rpc("rounds_export", {
        ...commonArgsOf(input, request.userId),
        p_distances: input.unit === "round" ? distancesArgOf(input) : null,
        p_ids: ids === null ? null : [...ids],
        p_limit: request.size,
      });
      // 戻り値は、出力の1回分の形(項目名も同じ)で返る。
      return (
        failureOfResponses([response]) ?? {
          status: "ok",
          data: response.data as RoundExportPage,
        }
      );
    },
  };
}
