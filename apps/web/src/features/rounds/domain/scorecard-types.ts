import type { Tables } from "@/types/supabase";

// スコアカードが扱う距離の行。
export type Distance = Pick<
  Tables<"distances">,
  | "id"
  | "position_key"
  | "distance"
  | "total_ends"
  | "arrows_per_end"
  | "target_face_id"
  | "is_marked"
>;

// スコアカードが扱う矢1本の記録。矢はマス(距離、エンド、`shot_number`)で識別し、`shot_number`が射順を兼ねる。
export type Shot = Pick<
  Tables<"shots">,
  | "distance_id"
  | "end_number"
  | "score_str"
  | "score_int"
  | "shot_number"
  | "shooter_number"
>;

// ラウンドの所有者。`shooter_number`は所有者が持つ射手の番号で、持たなければnull。`name`は名前を決めていなければnull。
export type RoundOwner = Pick<
  Tables<"round_owners">,
  "user_id" | "shooter_number"
> & { name: string | null };
