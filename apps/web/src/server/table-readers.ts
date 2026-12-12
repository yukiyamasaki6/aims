// 約束：表を直接読み書きする単位の表。生成型にある全ての表に、読み書きできる最上位の単位を1つ書く。
// 対象は、問い合わせ・更新・削除の`table`に書ける表である。埋め込み(列の文字列の`distances(...)`と、条件と並びの`referencedTable`)は、型で確かめないか、埋め込みの文字列に従うので、対象にしない。
// 埋め込みか関数を通してだけ読む表は`none`にする(どの単位の接続の`table`にも出ない)。
// 表のキーの過不足は型検査が止め(生成型に表を足したら、ここに行を足す)、読み手は構造上1つになる。
import type { Database } from "@/database-types";
import type { CallerOwner } from "./function-owners";

type Tables = Database["public"]["Tables"];

// 表のキーの過不足を止める形。
type ReaderTable<
  T extends Record<keyof Tables, CallerOwner | "none"> &
    Record<Exclude<keyof T, keyof Tables>, never>,
> = T;

type TableReader = ReaderTable<{
  // ラウンドの写しの取得と、的とプリセットの写しの取得・プリセットの削除。
  rounds: "rounds";
  round_invites: "rounds";
  target_faces: "rounds";
  preset_rounds: "rounds";
  // チームの一覧。
  teams: "teams";
  // 利用者の名前。
  users: "profile";
  // 埋め込みか関数を通してだけ読む表。
  distances: "none";
  round_owners: "none";
  shots: "none";
  preset_distances: "none";
  target_face_spots: "none";
  target_face_rings: "none";
  team_members: "none";
  team_invites: "none";
  round_events: "none";
  distance_events: "none";
  shot_events: "none";
  round_owner_events: "none";
}>;

// 単位Oが読み書きできる表の、生成型の行。
export type TablesOf<O extends CallerOwner> = {
  [K in keyof Tables as TableReader[K] extends O ? K : never]: Tables[K];
};
