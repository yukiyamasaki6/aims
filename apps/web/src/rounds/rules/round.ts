import type { Tables } from "@/database-types";
import type {
  CategoryOption,
  DistanceMode,
  WeatherOption,
  WindOption,
} from "./limits";

// ラウンドの状態。入力中は記録や編集を続けている途中、完了は利用者が入力を終えたと示した状態。
export type RoundStatus = "in_progress" | "completed";

// ラウンドの設定。天気と風のnullは未設定。
export type RoundConfig = {
  name: string;
  roundDate: string;
  category: CategoryOption;
  format: string;
  bowType: string;
  weather: WeatherOption | null;
  wind: WindOption | null;
};

// 設定のダイアログが編集する項目。名前はヘッダーの別の部品で編集する。
export type RoundSettings = Omit<RoundConfig, "name">;

// ラウンドの距離の行。`mode`だけ、生成型が`string`のため入力方式の型で絞る。`total`は小計入力の距離の小計で、未入力と素点入力の距離ではnull。
export type Distance = Pick<
  Tables<"distances">,
  | "id"
  | "position_key"
  | "distance"
  | "total_ends"
  | "arrows_per_end"
  | "target_face_id"
  | "is_marked"
  | "total"
> & { mode: DistanceMode };

// 矢1本の記録。矢はマス(距離、エンド、`shot_number`)で識別し、`shot_number`が射順を兼ねる。
// `x`・`y`は着弾位置(cm、的の中心が原点で右と上が正)。両方がnullなら着弾位置が無い。
export type Shot = Pick<
  Tables<"shots">,
  | "distance_id"
  | "end_number"
  | "score_str"
  | "score_int"
  | "shot_number"
  | "shooter_number"
  | "x"
  | "y"
>;

// ラウンドの所有者。`shooter_number`は所有者が持つ射手の番号で、持たなければnull。`name`は名前を決めていなければnull。
export type RoundOwner = Pick<
  Tables<"round_owners">,
  "user_id" | "shooter_number"
> & { name: string | null };

// ラウンドの招待コード。期限は、サーバーが期限切れの行を返さないので取得の時点では未来だが、端末に持つ間に過ぎうる。
export type RoundInvite = { code: string; expiresAt: string };

// 位置キーの順に並べ、同じキーはIDの順にする。サーバーの並び(位置キーはCの照合順)と同じ順になる。
export function comparePositionKey(
  leftKey: string,
  leftId: string,
  rightKey: string,
  rightId: string,
): number {
  if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1;
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

// 位置キーは、最後の有効な距離のキーより大きく、最後の文字を1つ進め、`z`以上なら`a`を足す。
// 同じキーの距離は(位置キー、ID)の順で並ぶため、削除済みの距離や同時に追加した距離と同じキーでもよい。
export function nextPositionKey(key: string): string {
  const lastChar = key.charCodeAt(key.length - 1);
  if (lastChar < "z".charCodeAt(0)) {
    return key.slice(0, -1) + String.fromCharCode(lastChar + 1);
  }
  return `${key}a`;
}

// 距離を射つ順に並べる比較。
export function compareDistancePosition(
  a: Pick<Distance, "id" | "position_key">,
  b: Pick<Distance, "id" | "position_key">,
): number {
  return comparePositionKey(a.position_key, a.id, b.position_key, b.id);
}
