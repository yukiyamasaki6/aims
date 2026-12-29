import type { DistanceMode } from "./limits";
import { compareDistancePosition, type Distance, type Shot } from "./round";

// 採点・集計に使う的のリング(描画用の半径・境界線などは扱わない)。
type ScoringRing = {
  score_str: string;
  score_int: number;
  z_index: number;
  color: string;
};

// 採点・集計に使う的の構成。的の一覧の1件(`TargetFaceOption`)は、この形を満たす。
export type ScoringTargetFace = {
  id: string;
  target_face_spots: { target_face_rings: ScoringRing[] }[];
};

// テンキーの1キー分の得点と配色。
export type ScoreKey = {
  scoreStr: string;
  scoreInt: number;
  color: string;
};

// 集計欄に出す2つの点数ラベルと、それぞれの本数。
// 表示順は常に「最高点数/X数」(Xが無い的では「最高点数/次点数」)。
type TopScoreSummary = {
  firstLabel: string;
  firstCount: number;
  secondLabel: string;
  secondCount: number;
};

// 合計点、射った1本あたりの平均点と、集計できる場合の最高点数などの本数。
export type ScoreSummary = {
  total: number;
  average: number | null;
  topScores: TopScoreSummary | null;
};

// 集計欄の2つの点数を数える基準となるリング。
// XリングがあればsecondはXリング、無ければ次点のリングを指す。
type TopScoreRule = {
  hasX: boolean;
  first: ScoringRing;
  second: ScoringRing;
};

// Mは的のリングではなく「的の外」を表す固定の得点のため、的の構成によらず常に同じ点数・色を使う。
export const MISS_SCORE: ScoreKey = {
  scoreStr: "M",
  scoreInt: 0,
  color: "#4CD964",
};

// 矢が、距離の構成(エンド数・射数/エンド・的)で有効か。サーバーの`shot_fits`と同じ判定にする。
// マスの番号は1〜射数/エンド。Mは的によらず有効。的のリングが手元に無い場合は、点数を判定せず有効とする(サーバーに委ねる)。
export function shotFitsDistance(
  distance: Pick<Distance, "total_ends" | "arrows_per_end" | "target_face_id">,
  shot: { endNumber: number; shotNumber: number },
  score: { scoreStr: string; scoreInt: number },
  targetFaces: ScoringTargetFace[],
): boolean {
  if (shot.endNumber < 1 || shot.endNumber > distance.total_ends) return false;
  if (shot.shotNumber < 1 || shot.shotNumber > distance.arrows_per_end) {
    return false;
  }
  if (score.scoreStr === "M" && score.scoreInt === 0) return true;
  const targetFace = targetFaces.find((f) => f.id === distance.target_face_id);
  const rings = uniqueRingsFor(targetFace);
  if (rings.length === 0) return true;
  return rings.some(
    (r) => r.score_str === score.scoreStr && r.score_int === score.scoreInt,
  );
}

// 距離の生きている矢が全て、距離の構成(エンド数・射数/エンド・的)に収まるか。サーバーの`update_distance`が構成の変更を拒否する条件(`shot_fits`を満たさない矢がある)の否定である。
// 射数/エンドの上限は、マスの番号の範囲で守られる(マスごとに1本)。
// 渡す矢は生きている矢だけとし、他の距離の矢は無視する。
export function shotsFitDistance(
  distance: Pick<
    Distance,
    "id" | "total_ends" | "arrows_per_end" | "target_face_id"
  >,
  shots: Pick<
    Shot,
    "distance_id" | "end_number" | "shot_number" | "score_str" | "score_int"
  >[],
  targetFaces: ScoringTargetFace[],
): boolean {
  return shots
    .filter((s) => s.distance_id === distance.id)
    .every((shot) =>
      shotFitsDistance(
        distance,
        { endNumber: shot.end_number, shotNumber: shot.shot_number },
        { scoreStr: shot.score_str, scoreInt: shot.score_int },
        targetFaces,
      ),
    );
}

// 距離の的に実在する点数のリングだけを、点数ごとに1つに重複排除して返す。
// 3つ目の的(トライアングル/バーティカル)は、同じ的の全てのスポットが同じ点数構成を持つ(`supabase/tests/target_faces.sql`のテストが保証する)。異なる的が加わる場合も考慮して全スポットのリングを対象にする。
function uniqueRingsFor(targetFace: ScoringTargetFace | undefined) {
  const allRings = (targetFace?.target_face_spots ?? []).flatMap(
    (spot) => spot.target_face_rings,
  );
  return Array.from(new Map(allRings.map((r) => [r.score_str, r])).values());
}

function ringsByZindexDesc(targetFace: ScoringTargetFace | undefined) {
  return uniqueRingsFor(targetFace).sort((a, b) => b.z_index - a.z_index);
}

// 的にXリングがあるかどうかで、集計欄に出す2つの点数の基準を決める。
// Xリングがあれば「最高点数(Xを含む実点数)/X数」、無ければ「最高点数/次点数」とする。
// フィールド的のように最高点が10未満の的でも、実在する点数で動的に決まる。
function topScoreRuleFor(
  targetFace: ScoringTargetFace | undefined,
): TopScoreRule | null {
  const rings = ringsByZindexDesc(targetFace);
  const top = rings[0];
  if (!top) return null;

  const hasX = top.score_str === "X";
  const [first, next] = rings.filter((r) => r.score_str !== "X");
  if (!first) return null;
  if (hasX) return { hasX, first, second: top };
  if (!next) return null;
  return { hasX, first, second: next };
}

// ラウンド全体の集計は、全ての距離で的のX有無・最高点数・次点数が一致する場合のみ意味を持つ。
// 例えば18mが10点的・30mが6点的だと「X数」も「10」も両方の距離を跨いで比較できないため、一致しなければnullを返す。
// 一致する場合、カウントの基準となるリング構成は先頭の距離の的を代表として使う。X有無は、次点の点数名がXかで決まるため、点数名の一致に含まれる。
function roundTopScoreRule(
  distances: Distance[],
  targetFaces: ScoringTargetFace[],
): TopScoreRule | null {
  const perDistance = distances.map((d) =>
    topScoreRuleFor(targetFaces.find((f) => f.id === d.target_face_id)),
  );
  const first = perDistance[0];
  if (!first) return null;

  const allSame = perDistance.every(
    (rule) =>
      rule !== null &&
      rule.first.score_str === first.first.score_str &&
      rule.second.score_str === first.second.score_str,
  );
  return allSame ? first : null;
}

// X以外は常に実点数(score_int)で数える。
// 最高点数はXも含めた実点数で数える(Xは最高点数のリングに含まれる特別な当たりであり、別の点数帯ではないため)。
// X数だけはリング種別(score_str)で数える(score_intだけでは「10」と区別できないため)。
function countTopScores(
  rule: TopScoreRule,
  shots: readonly Shot[],
): TopScoreSummary {
  const firstCount = shots.filter(
    (s) => s.score_int === rule.first.score_int,
  ).length;
  const secondCount = rule.hasX
    ? shots.filter((s) => s.score_str === "X").length
    : shots.filter((s) => s.score_int === rule.second.score_int).length;
  return {
    firstLabel: rule.first.score_str,
    firstCount,
    secondLabel: rule.second.score_str,
    secondCount,
  };
}

function sumScores(shots: readonly Shot[]): number {
  return shots.reduce((sum, s) => sum + s.score_int, 0);
}

// 距離の小計。入力した小計(未入力は0)と、有効な矢の点数の和の和である。小計入力の距離は矢を持たず、素点入力の距離は小計を持たないので、入力方式で分けずに求める。
// サーバーの`distance_subtotal`と同じ式で、詳細、ホームのカード、CSVの値が使う。
export function distanceSubtotal(
  total: number | null,
  scores: readonly number[],
): number {
  return scores.reduce((sum, score) => sum + score, total ?? 0);
}

// 距離で射った本数。素点入力の距離は記録した矢の本数、小計入力の距離は、入力済みなら総エンド数×射数/エンド、未入力なら0。平均点の分母とCSVの射った本数が使う。
export function distanceArrows(distance: {
  mode: DistanceMode;
  total: number | null;
  totalEnds: number;
  arrowsPerEnd: number;
  shotCount: number;
}): number {
  if (distance.mode === "shots") return distance.shotCount;
  return distance.total === null
    ? 0
    : distance.totalEnds * distance.arrowsPerEnd;
}

// 小計の上限(総エンド数×射数/エンド×的の最高点)。サーバーの`distance_total_limit`と同じ値である。
// 的のリングが手元に無い場合は、上限を判定できないのでnull(サーバーに委ねる)。
export function distanceTotalLimit(
  distance: Pick<Distance, "total_ends" | "arrows_per_end" | "target_face_id">,
  targetFaces: ScoringTargetFace[],
): number | null {
  const rings = uniqueRingsFor(
    targetFaces.find((f) => f.id === distance.target_face_id),
  );
  if (rings.length === 0) return null;
  const top = Math.max(...rings.map((r) => r.score_int));
  return distance.total_ends * distance.arrows_per_end * top;
}

// 距離の小計と射った本数。
function distanceScore(
  distance: Distance,
  shots: readonly Shot[],
): { total: number; arrows: number } {
  const own = shots.filter((s) => s.distance_id === distance.id);
  return {
    total: distanceSubtotal(
      distance.total,
      own.map((s) => s.score_int),
    ),
    arrows: distanceArrows({
      mode: distance.mode,
      total: distance.total,
      totalEnds: distance.total_ends,
      arrowsPerEnd: distance.arrows_per_end,
      shotCount: own.length,
    }),
  };
}

// 射った本数が0なら、平均点を持たない。
function averageOf(total: number, arrows: number): number | null {
  return arrows > 0 ? total / arrows : null;
}

// 距離の的に実在する点数だけを、中心側(z_indexの大きい順)から並べ、末尾に固定のMを加えてテンキーのキーとする。
// 的によってリング数が異なる(例: 6点的は1〜4が無い)ため、固定のキー一覧は持たない。
export function scoreKeysFor(
  targetFace: ScoringTargetFace | undefined,
): ScoreKey[] {
  const scoreKeys = ringsByZindexDesc(targetFace).map((r) => ({
    scoreStr: r.score_str,
    scoreInt: r.score_int,
    color: r.color,
  }));
  return [...scoreKeys, MISS_SCORE];
}

// ラウンド全体の合計点(距離の小計の和)と平均点(分母は距離の射った本数の和)と、全ての距離の的で集計できる場合の最高点数などの本数を求める。
// 小計入力の距離が1つでもあれば、矢ごとの本数が分からないので、最高点数などは集計しない。
export function summarizeRound(
  distances: Distance[],
  targetFaces: ScoringTargetFace[],
  shots: Shot[],
): ScoreSummary {
  const scores = distances.map((d) => distanceScore(d, shots));
  const total = scores.reduce((sum, score) => sum + score.total, 0);
  const arrows = scores.reduce((sum, score) => sum + score.arrows, 0);
  const rule = distances.some((d) => d.mode === "total")
    ? null
    : roundTopScoreRule(distances, targetFaces);
  return {
    total,
    average: averageOf(total, arrows),
    topScores: rule ? countTopScores(rule, shots) : null,
  };
}

// 距離の小計と平均点と、その距離の的で集計できる場合の最高点数などの本数を求める。小計入力の距離では、最高点数などは集計しない。
export function summarizeDistance(
  distance: Distance,
  targetFace: ScoringTargetFace | undefined,
  shots: readonly Shot[],
): ScoreSummary {
  const { total, arrows } = distanceScore(distance, shots);
  const rule = distance.mode === "total" ? null : topScoreRuleFor(targetFace);
  return {
    total,
    average: averageOf(total, arrows),
    topScores: rule
      ? countTopScores(
          rule,
          shots.filter((s) => s.distance_id === distance.id),
        )
      : null,
  };
}

// エンドの小計を求める。
// 1本も記録されていないエンドは、0点と区別して小計を持たない(null)。
export function endSubtotal(endShots: Shot[]): number | null {
  if (endShots.length === 0) return null;
  return sumScores(endShots);
}

// 分析でまとめられる距離は、的、距離(m)、Marked/Unmarkedが全て同じ距離である。距離(m)の無い距離は、ほかのどの距離とも同じにならない。
export function isSameCondition(a: Distance, b: Distance): boolean {
  return (
    a.id === b.id ||
    (a.distance !== null &&
      a.distance === b.distance &&
      a.target_face_id === b.target_face_id &&
      a.is_marked === b.is_marked)
  );
}

// 分析の対象の距離の有効な選択を、射つ順で返す。選んだ距離のうち残っているもので、最初の距離と条件が同じもの。無ければ先頭の距離。
export function selectedDistances(
  distances: readonly Distance[],
  chosenIds: readonly string[],
): Distance[] {
  const sorted = [...distances].sort(compareDistancePosition);
  const chosen = sorted.filter((d) => chosenIds.includes(d.id));
  const [first] = chosen;
  if (!first) return sorted.slice(0, 1);
  return chosen.filter((d) => isSameCondition(first, d));
}

// 距離を押した後の選択。条件が違えばその距離だけにし、同じなら足すか外す。最後の1つは外さない。
export function toggleDistance(
  selected: readonly Distance[],
  distance: Distance,
): string[] {
  const [first] = selected;
  if (!first || !isSameCondition(first, distance)) return [distance.id];
  const ids = selected.map((d) => d.id);
  if (!ids.includes(distance.id)) return [...ids, distance.id];
  return ids.length === 1 ? ids : ids.filter((id) => id !== distance.id);
}

// エンドと射順の番号の有効な選択。対象の最大の番号までのものを小さい順に返す。空は「全」。
export function selectedNumbers(
  chosen: readonly number[],
  max: number,
): number[] {
  return chosen.filter((n) => n <= max).sort((a, b) => a - b);
}

// 番号を押した後の選択。有効な選択に足すか外すので、対象に無い番号は残らない。
export function toggleNumber(
  selected: readonly number[],
  value: number,
): number[] {
  return selected.includes(value)
    ? selected.filter((n) => n !== value)
    : [...selected, value];
}

// 得点分布。的の点数(テンキーのキーと同じ順)ごとの本数と、その合計。矢がどの距離やラウンドのものかは問わない。
export function scoreDistribution(
  targetFace: ScoringTargetFace | undefined,
  shots: readonly Shot[],
): {
  rows: (ScoreKey & { count: number })[];
  total: number;
} {
  const rows = scoreKeysFor(targetFace).map((key) => ({
    ...key,
    count: shots.filter((s) => s.score_str === key.scoreStr).length,
  }));
  return { rows, total: rows.reduce((sum, row) => sum + row.count, 0) };
}

// 点数分布の平均と母標準偏差。Xは10点、Mは0点の1本として数える(`scoreInt`)。矢が無ければnull。
export function scoreStatistics(
  rows: readonly { scoreInt: number; count: number }[],
): { average: number | null; deviation: number | null } {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (total === 0) return { average: null, deviation: null };
  const average =
    rows.reduce((sum, row) => sum + row.scoreInt * row.count, 0) / total;
  const variance =
    rows.reduce(
      (sum, row) => sum + (row.scoreInt - average) ** 2 * row.count,
      0,
    ) / total;
  return { average, deviation: Math.sqrt(variance) };
}

// エンドごとの得点。距離の列の順、距離の中はエンドの昇順に並べ、数える矢の本数と点数の和を持つ。エンドの絞り込みがあれば選んだ番号だけを並べ、射順と射手の絞り込みは数える矢に効く。射手のnullと、番号の空は「全」である。
export function endScores(
  distances: readonly Pick<Distance, "id" | "total_ends">[],
  shots: readonly Shot[],
  {
    shooter,
    endNumbers,
    shotNumbers,
  }: {
    shooter: number | null;
    endNumbers: readonly number[];
    shotNumbers: readonly number[];
  },
): { distanceId: string; end: number; count: number; sum: number }[] {
  return distances.flatMap((distance) =>
    Array.from({ length: distance.total_ends }, (_, index) => index + 1)
      .filter((end) => endNumbers.length === 0 || endNumbers.includes(end))
      .map((end) => {
        const counted = shots.filter(
          (s) =>
            s.distance_id === distance.id &&
            s.end_number === end &&
            (shooter === null || s.shooter_number === shooter) &&
            (shotNumbers.length === 0 || shotNumbers.includes(s.shot_number)),
        );
        return {
          distanceId: distance.id,
          end,
          count: counted.length,
          sum: sumScores(counted),
        };
      }),
  );
}

// 得点推移に出す値(エンドの合計か1射平均)の、最高、最低、母標準偏差。値が無ければnull。
export function trendStatistics(values: readonly number[]): {
  max: number | null;
  min: number | null;
  deviation: number | null;
} {
  const { deviation } = scoreStatistics(
    values.map((value) => ({ scoreInt: value, count: 1 })),
  );
  const present = values.length > 0;
  return {
    max: present ? Math.max(...values) : null,
    min: present ? Math.min(...values) : null,
    deviation,
  };
}
