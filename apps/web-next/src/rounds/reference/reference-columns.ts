// 的とプリセットの取得で選ぶ列。端末の写しの形の印(`shape`)でもあり、取得する列を変えると、変える前の写しは読まれない。
// E2Eの補助が、端末の写しを作り、確かめるために、このファイルを直接読む(ほかのファイルを読まないのはそのため)。

export const TARGET_FACE_SELECT =
  "id, placement, size, format, bow_type, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))";

export const ROUND_PRESET_SELECT =
  "id, name, format, bow_type, owner_id, created_at, preset_distances(id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, target_faces(size, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))))";
