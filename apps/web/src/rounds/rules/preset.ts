import type { Tables } from "@/database-types";
import { comparePositionKey } from "./round";
import type { TargetFaceLayout } from "./target-face";

// プリセットの値。表の列は生成型から導き、結合(`target_faces`、`preset_distances`)だけ足す。
// 取得の行の列名のまま持ち、端末へ保存する値の形は変えない。
export type PresetDistance = Pick<
  Tables<"preset_distances">,
  | "id"
  | "position_key"
  | "distance"
  | "is_marked"
  | "total_ends"
  | "arrows_per_end"
  | "target_face_id"
> & {
  target_faces: TargetFaceLayout;
};

export type Preset = Pick<
  Tables<"preset_rounds">,
  "id" | "name" | "format" | "bow_type"
> & {
  preset_distances: PresetDistance[];
};

// 取得した行。個人のプリセットはowner_idを持つ。
export type PresetRecord = Preset &
  Pick<Tables<"preset_rounds">, "owner_id" | "created_at">;

// 個人と公式に分けた、並べたプリセット。端末へ保存する形でもある。
export type Presets = { personal: Preset[]; global: Preset[] };

// 距離を位置の順に並べる。元を変えない。
export function presetDistancesInOrder(preset: Preset): PresetDistance[] {
  return [...preset.preset_distances].sort((a, b) =>
    comparePositionKey(a.position_key, a.id, b.position_key, b.id),
  );
}
