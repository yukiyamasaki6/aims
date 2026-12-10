// 的とプリセットの一覧の並び。取得した一覧を、写しに残す前に1度だけ並べる。
import {
  BOW_TYPE_OPTIONS,
  FORMAT_OPTIONS,
  type PresetRecord,
  type Presets,
  presetDistancesInOrder,
  type TargetFaceOption,
} from "../rules";

// 配置の分類。値はDBのCHECKで選択肢のどれかに限られ、並びは一覧の表示順に使う。
const PLACEMENT_OPTIONS = ["single", "triangle", "vertical"] as const;

// 選択肢の並びでの位置。無ければ-1。
function optionIndex(options: readonly string[], value: string): number {
  return options.indexOf(value);
}

// 全スポットのリングのうち、最も低い点数。同じ的のスポットは、同じ得点構成を持つ前提とする。
function minScoreOf(face: TargetFaceOption): number {
  return Math.min(
    ...face.target_face_spots.flatMap((spot) =>
      spot.target_face_rings.map((ring) => ring.score_int),
    ),
  );
}

// リカーブかベアボウに対応する的は0、コンパウンドだけの的は1。
function bowGroupOf(face: TargetFaceOption): number {
  return face.bow_type.some(
    (bowType) => bowType === "recurve" || bowType === "barebow",
  )
    ? 0
    : 1;
}

// 種類(outdoor→indoor→field)→サイズ(大→小)→弓種(リカーブかベアボウを含む→コンパウンドだけ)→配置→点数帯の下限(低→高)の順に並べる。IDは同順位の並びを再現するためだけに使う。
function compareTargetFaces(a: TargetFaceOption, b: TargetFaceOption): number {
  return (
    optionIndex(FORMAT_OPTIONS, a.format) -
      optionIndex(FORMAT_OPTIONS, b.format) ||
    b.size - a.size ||
    bowGroupOf(a) - bowGroupOf(b) ||
    optionIndex(PLACEMENT_OPTIONS, a.placement) -
      optionIndex(PLACEMENT_OPTIONS, b.placement) ||
    minScoreOf(a) - minScoreOf(b) ||
    a.id.localeCompare(b.id)
  );
}

// 元を変えない。
export function orderTargetFaces(
  records: readonly TargetFaceOption[],
): TargetFaceOption[] {
  return [...records].sort(compareTargetFaces);
}

// プリセット名は自由入力で内容を反映するとは限らないため、名前ではなく
// 実際のラウンド構成（種別→弓種→距離）で並べる。名前ベースの自然順ソートは
// 日本語の読みの曖昧さ（漢字）等の限界があり不採用とした。
// 距離は同じ種別・弓種の中で「距離の数が多いほど上」「同数なら先頭から見て
// 距離が大きい方が上」という、距離・サイズを大きい方から並べるアーチェリー
// 界隈の慣習に合わせる。最後まで並びが同じ場合は作成日時が新しい方を上にする。
function comparePresets(a: PresetRecord, b: PresetRecord): number {
  const formatDiff =
    optionIndex(FORMAT_OPTIONS, a.format) -
    optionIndex(FORMAT_OPTIONS, b.format);
  if (formatDiff !== 0) return formatDiff;

  const bowTypeDiff =
    optionIndex(BOW_TYPE_OPTIONS, a.bow_type) -
    optionIndex(BOW_TYPE_OPTIONS, b.bow_type);
  if (bowTypeDiff !== 0) return bowTypeDiff;

  const aDistances = presetDistancesInOrder(a).map(
    (d) => d.distance ?? Number.NEGATIVE_INFINITY,
  );
  const bDistances = presetDistancesInOrder(b).map(
    (d) => d.distance ?? Number.NEGATIVE_INFINITY,
  );

  if (aDistances.length !== bDistances.length) {
    return bDistances.length - aDistances.length;
  }

  for (let i = 0; i < aDistances.length; i++) {
    if (aDistances[i] !== bDistances[i]) {
      return bDistances[i] - aDistances[i];
    }
  }

  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

// 並べて、owner_idの有無で個人と公式に振り分ける。元を変えない。行は取得した形のまま残す(端末の写しの値の形を変えない)。
export function presetsOf(records: readonly PresetRecord[]): Presets {
  const sorted = [...records].sort(comparePresets);
  return {
    personal: sorted.filter((p) => p.owner_id !== null),
    global: sorted.filter((p) => p.owner_id === null),
  };
}
