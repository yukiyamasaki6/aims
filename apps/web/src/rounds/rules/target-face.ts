import type { Tables } from "@/database-types";

export type TargetFaceRing = Pick<
  Tables<"target_face_rings">,
  "radius" | "color" | "line_color" | "z_index" | "score_str" | "score_int"
>;

export type TargetFaceSpotLayout = Pick<
  Tables<"target_face_spots">,
  "center_x" | "center_y"
> & {
  target_face_rings: TargetFaceRing[];
};

export type TargetFaceLayout = {
  size: number;
  target_face_spots: TargetFaceSpotLayout[];
};

// 的の一覧に見つからなければ"missing"。
export type TargetFaceView = TargetFaceLayout | "missing";

// 的の一覧の1件。端末に写して持つ形でもある。
export type TargetFaceOption = Pick<
  Tables<"target_faces">,
  "id" | "placement" | "size" | "format" | "bow_type"
> & {
  target_face_spots: TargetFaceSpotLayout[];
};

export function lookupTargetFace<T extends { id: string }>(
  faces: T[],
  id: string,
): T | "missing" {
  return faces.find((f) => f.id === id) ?? "missing";
}

// 的の絞り込みで、種別・弓種を限定しないことを表す値。
export const FILTER_ALL = "all";

// 種別・弓種のそれぞれについて、FILTER_ALLなら絞り込まない。
export function filterTargetFaces<
  T extends { format: string; bow_type: string[] },
>(targetFaces: T[], format: string, bowType: string): T[] {
  return targetFaces.filter(
    (f) =>
      (format === FILTER_ALL || f.format === format) &&
      (bowType === FILTER_ALL || f.bow_type.includes(bowType)),
  );
}
