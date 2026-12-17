// E2Eの補助(`tests/e2e/helpers/reference-data.ts`)が読むので、実行時にほかのファイルをimportしない(型のimportだけにする)。
import type { TargetFaceOption } from "../rules";

// 写しの版1の形の印(`shape`)。配布済みの端末が書いた列の一覧で、取得の列を変えても変わらない。
export const FIRST_TARGET_FACE_SHAPE =
  "id, placement, size, format, bow_type, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))";

export const FIRST_PRESET_SHAPE =
  "id, name, format, bow_type, owner_id, created_at, preset_distances(id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, target_faces(size, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))))";

// 配布済みの端末が残した的の写しを、保存の名前と値の形のまま置く。
export function storeTargetFaceCopy(
  userId: string,
  faces: readonly TargetFaceOption[],
): void {
  localStorage.setItem(
    `aims:reference:target-faces:${userId}`,
    JSON.stringify({ shape: FIRST_TARGET_FACE_SHAPE, data: faces }),
  );
}
