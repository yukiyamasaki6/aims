import type { Shot } from "./round";
import type { TargetFaceSpotLayout } from "./target-face";

// 標準偏差を、矢の50%を含む円の直径にする倍率。
const HALF_DIAMETER_FACTOR = 2 * Math.sqrt(2 * Math.log(2));

type Point = { x: number; y: number };

// 着弾位置(cm、右と上が正)のまとまり。矢がどの距離やラウンドのものかは問わない。
// `points`は着弾位置のある矢の、最も近いスポット(同じ距離なら先のもの)の中心からの位置。`center`はその平均(群の中心)、`offset`は的の中心から群の中心までの距離で、矢が無ければnull。
// `diameter`は集矢直径で、矢が2本未満ならnull。`ellipse`は50%楕円の長径、短径、長径の向き(右から反時計回りのラジアン)で、矢が3本未満ならnull。
export function shotGrouping(
  shots: readonly Pick<Shot, "x" | "y">[],
  spots: readonly Pick<TargetFaceSpotLayout, "center_x" | "center_y">[],
): {
  points: Point[];
  center: Point | null;
  offset: number | null;
  diameter: number | null;
  ellipse: { major: number; minor: number; angle: number } | null;
} {
  const points = shots.flatMap(({ x, y }) => {
    if (x === null || y === null) return [];
    const distances = spots.map((s) =>
      Math.hypot(x - s.center_x, y - s.center_y),
    );
    const spot = spots[distances.indexOf(Math.min(...distances))];
    return [{ x: x - (spot?.center_x ?? 0), y: y - (spot?.center_y ?? 0) }];
  });
  const n = points.length;
  if (n === 0) {
    return {
      points,
      center: null,
      offset: null,
      diameter: null,
      ellipse: null,
    };
  }
  const center = {
    x: points.reduce((sum, p) => sum + p.x, 0) / n,
    y: points.reduce((sum, p) => sum + p.y, 0) / n,
  };
  const offset = Math.hypot(center.x, center.y);
  if (n < 2) {
    return { points, center, offset, diameter: null, ellipse: null };
  }
  // 共分散行列(分母はn−1)。
  const covariance = (of: (dx: number, dy: number) => number) =>
    points.reduce((sum, p) => sum + of(p.x - center.x, p.y - center.y), 0) /
    (n - 1);
  const sxx = covariance((dx) => dx * dx);
  const syy = covariance((_, dy) => dy * dy);
  const sxy = covariance((dx, dy) => dx * dy);
  const diameter = HALF_DIAMETER_FACTOR * Math.sqrt((sxx + syy) / 2);
  if (n < 3) return { points, center, offset, diameter, ellipse: null };
  const mean = (sxx + syy) / 2;
  const half = Math.hypot((sxx - syy) / 2, sxy);
  // 固有値は、丸めの誤差で0を下回らないようにする。
  const axis = (eigenvalue: number) =>
    HALF_DIAMETER_FACTOR * Math.sqrt(Math.max(0, eigenvalue));
  return {
    points,
    center,
    offset,
    diameter,
    ellipse: {
      major: axis(mean + half),
      minor: axis(mean - half),
      angle: Math.atan2(2 * sxy, sxx - syy) / 2,
    },
  };
}
