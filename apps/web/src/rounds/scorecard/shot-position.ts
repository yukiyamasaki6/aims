// 的入力で、着弾位置から点数を決める判断。位置からの判定は詳細の画面の入力の手段で、記録の規則とサーバーは確かめない。
import {
  MISS_SCORE,
  type ShotValue,
  type TargetFaceSpotLayout,
} from "../rules";

// 着弾位置(cm)。的のスポットの中心と同じ座標で、的の中心が原点、右と上が正。
export type ShotPosition = { x: number; y: number };

// 的入力で書く矢の値(射手を除く)。
export type PositionedScore = Omit<ShotValue, "shooterNumber"> & ShotPosition;

// 0.01cmの単位の整数にする(半分は0から遠い方へ丸める)。記録する座標はこれを100で割った値なので、サーバーの`round(_, 2)`は値を変えず、点数を決めた座標がそのまま記録される。整数で比べるのは、境界の判定に浮動小数の誤差を入れないためである。
function hundredths(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value) * 100) || 0;
}

// 座標を0.01cmの単位に丸め、丸めた座標で点数を決める。点数は、座標を含む帯のうち最も内側の帯の点数で、帯の半径ちょうどの点はその帯に含める。どの帯にも含まれなければMである。
// 的の寸法(スポットの中心と帯の半径)は0.01cmの単位の値なので、0.01cmの整数で比べ、境界の判定に浮動小数の誤差を入れない。
export function scoreAtPosition(
  spots: readonly TargetFaceSpotLayout[],
  position: ShotPosition,
): PositionedScore {
  const x = hundredths(position.x);
  const y = hundredths(position.y);
  let hit: { radius: number; scoreStr: string; scoreInt: number } | null = null;
  for (const spot of spots) {
    const dx = x - hundredths(spot.center_x);
    const dy = y - hundredths(spot.center_y);
    const squared = dx * dx + dy * dy;
    for (const ring of spot.target_face_rings) {
      const radius = hundredths(ring.radius);
      if (squared <= radius * radius && (!hit || radius < hit.radius)) {
        hit = { radius, scoreStr: ring.score_str, scoreInt: ring.score_int };
      }
    }
  }
  return {
    scoreStr: hit?.scoreStr ?? MISS_SCORE.scoreStr,
    scoreInt: hit?.scoreInt ?? MISS_SCORE.scoreInt,
    x: x / 100,
    y: y / 100,
  };
}
