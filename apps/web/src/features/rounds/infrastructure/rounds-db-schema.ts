// biome-ignore-all lint/style/useNamingConvention: 生成した型(types/supabase.ts)のスキーマの形(Functions、Tables、Row)と同じ名前で宣言するため。
import type { Database } from "@/types/supabase";

export type { Json } from "@/types/supabase";

type Full = Database["public"];

type CreateDistance = Full["Functions"]["create_distance"];

// 距離の作成は、SQL側が`p_distance`にnullを受け付ける(未定の距離)が、生成した型は数値で出力する。
type CreateDistanceWithNullable = Omit<CreateDistance, "Args"> & {
  Args: Omit<CreateDistance["Args"], "p_distance"> & {
    p_distance: number | null;
  };
};

type SetOwnerNumber = Full["Functions"]["set_round_owner_number"];

// 射手の番号の変更は、SQL側が`p_shooter_number`にnullを受け付ける(番号を外す)が、生成した型は数値で出力する。
type SetOwnerNumberWithNullable = Omit<SetOwnerNumber, "Args"> & {
  Args: Omit<SetOwnerNumber["Args"], "p_shooter_number"> & {
    p_shooter_number: number | null;
  };
};

// 履歴の取得と出力は、SQL側が種別・弓種・得点の向きと`Position`の引数にnullを受け付けるが、生成した型は値の型だけで出力する。
// `Position`は、履歴の取得では続きの起点(nullは先頭のページ)、出力では受け取る項目のID(nullは初回)である。
type NullableHistoryArgs<
  F extends { Args: object },
  Position extends object,
> = Omit<F, "Args"> & {
  Args: Omit<
    F["Args"],
    "p_format" | "p_bow_type" | "p_score_direction" | keyof Position
  > & {
    p_score_direction: string | null;
    p_format: string | null;
    p_bow_type: string | null;
  } & Position;
};

type ListPosition = { p_after_id: string | null };
type ExportPosition = { p_ids: string[] | null };

// ラウンドが使うデータベースのスキーマの部分。生成した型(`types/supabase.ts`)の部分集合で、列の定義は手で書かない。
export type RoundsDbSchema = {
  Functions: Pick<
    Full["Functions"],
    | "create_round"
    | "update_round"
    | "disable_round"
    | "update_distance"
    | "disable_distance"
    | "save_round_as_preset"
    | "record_shots"
    | "clear_shots"
    | "add_round_owner"
    | "leave_round"
    | "cancellable_round_owner_ids"
    | "cancel_round_owner_addition"
  > & {
    create_distance: CreateDistanceWithNullable;
    set_round_owner_number: SetOwnerNumberWithNullable;
    owned_rounds: Full["Functions"]["owned_rounds"];
    rounds_list: NullableHistoryArgs<
      Full["Functions"]["rounds_list"],
      ListPosition
    >;
    distances_list: NullableHistoryArgs<
      Full["Functions"]["distances_list"],
      ListPosition
    >;
    rounds_export: NullableHistoryArgs<
      Full["Functions"]["rounds_export"],
      ExportPosition
    >;
    distances_export: NullableHistoryArgs<
      Full["Functions"]["distances_export"],
      ExportPosition
    >;
  };
  Tables: {
    users: {
      Row: Pick<Full["Tables"]["users"]["Row"], "id" | "name">;
    };
    rounds: {
      Row: Pick<
        Full["Tables"]["rounds"]["Row"],
        | "id"
        | "disabled_at"
        | "status"
        | "date"
        | "format"
        | "bow_type"
        | "created_at"
      >;
    };
    distances: {
      Row: Pick<Full["Tables"]["distances"]["Row"], "position_key" | "id">;
    };
    round_owners: {
      Row: Pick<
        Full["Tables"]["round_owners"]["Row"],
        "user_id" | "shooter_number" | "created_at"
      >;
    };
    target_faces: { Row: Record<never, never> };
    teams: { Row: Record<never, never> };
    preset_rounds: { Row: Pick<Full["Tables"]["preset_rounds"]["Row"], "id"> };
  };
};
