// 紹介の図に共通の矢。長さは約140(図の座標)で、矢先を左下に向け、水平から60度傾ける(ARROW_ANGLE は、上向きから時計回りの角度)。線の太さは親の値のまま、色は省略すると親の色。
const ARROW_ANGLE = 210;

// 矢の形は、矢全体の高さ134.5に合わせた、矢の中心を原点とする座標で決めた。
// 鏃: 先端が上の二等辺三角形(底辺の幅は、羽根の幅よりわずかに広い)。矢柄: 線。矢羽根: 上と下が山形(「^」)の、2段のシェブロンで、上の山形の肩から下端までは、羽根の幅(2×ARROW_HALF_WIDTH)の矩形で、下端の中央に、上の山形と同じ傾きの谷がある。
// 矢の角の丸み(半径)。鏃の3つの角と、矢羽根の全ての角で同じ。
const ARROW_CORNER = 3;
const ARROW_HALF_WIDTH = 18.6;
const ARROW_HEAD = [
  [0, -81.3],
  [19.8, -41.7],
  [-19.8, -41.7],
] as const;
// 矢羽根: 上の山形の頂点、肩、下端、谷の幅と頂点
const ARROW_FLETCH_APEX = 11.2;
const ARROW_FLETCH_SHOULDER = 26.1;
const ARROW_BOTTOM = 58;
const ARROW_NOTCH = { halfWidth: 13.4, apex: 45.9 };
const ARROW_FLETCH = [
  [0, ARROW_FLETCH_APEX],
  [ARROW_HALF_WIDTH, ARROW_FLETCH_SHOULDER],
  [ARROW_HALF_WIDTH, ARROW_BOTTOM],
  [ARROW_NOTCH.halfWidth, ARROW_BOTTOM],
  [0, ARROW_NOTCH.apex],
  [-ARROW_NOTCH.halfWidth, ARROW_BOTTOM],
  [-ARROW_HALF_WIDTH, ARROW_BOTTOM],
  [-ARROW_HALF_WIDTH, ARROW_FLETCH_SHOULDER],
] as const;
// 矢柄(線)の、鏃の中から羽根の中までの範囲(上端・下端のy)
const ARROW_SHAFT = [-45, 20] as const;
// ARROW_ANGLE だけ傾けた矢の、外接の範囲(矢の原点からの座標)
const ARROW_BOUNDS = (() => {
  const rad = (ARROW_ANGLE * Math.PI) / 180;
  const points = [...ARROW_HEAD, ...ARROW_FLETCH];
  const xs = points.map(([x, y]) => x * Math.cos(rad) - y * Math.sin(rad));
  const ys = points.map(([x, y]) => x * Math.sin(rad) + y * Math.cos(rad));
  return {
    x: { min: Math.min(...xs), max: Math.max(...xs) },
    y: { min: Math.min(...ys), max: Math.max(...ys) },
  };
})();
// 傾けた矢の、外接の範囲の高さ
export const ARROW_HEIGHT = ARROW_BOUNDS.y.max - ARROW_BOUNDS.y.min;
// 外接の範囲の中央(矢の原点からのずれ)。このずれを打ち消して置き、見た目の中央を矢の位置にそろえる。
const ARROW_OFFSET = {
  x: (ARROW_BOUNDS.x.max + ARROW_BOUNDS.x.min) / 2,
  y: (ARROW_BOUNDS.y.max + ARROW_BOUNDS.y.min) / 2,
};

type Point = readonly [number, number];

// 全ての角を半径radiusの円弧で丸めた多角形のパス
function roundedPolygon(points: readonly Point[], radius: number) {
  const unit = (from: Point, to: Point) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  };
  const corners = points.map((p, i) => {
    const prev = points[(i + points.length - 1) % points.length];
    const next = points[(i + 1) % points.length];
    const u1 = unit(p, prev);
    const u2 = unit(p, next);
    const cut = radius / Math.tan(Math.acos(u1[0] * u2[0] + u1[1] * u2[1]) / 2);
    const turn =
      (p[0] - prev[0]) * (next[1] - p[1]) - (p[1] - prev[1]) * (next[0] - p[0]);
    return `${p[0] + u1[0] * cut} ${p[1] + u1[1] * cut}A${radius} ${radius} 0 0 ${turn > 0 ? 1 : 0} ${p[0] + u2[0] * cut} ${p[1] + u2[1] * cut}`;
  });
  return `M${corners.join("L")}Z`;
}

// 矢1本。(x, y)は、傾けた矢の見た目の中央。鏃・矢柄(線)・矢羽根。鏃と矢羽根は、塗りだけで、角の丸みは ARROW_CORNER にそろえる。
export function ArrowMark({
  x,
  y,
  color,
}: {
  x: number;
  y: number;
  color?: string;
}) {
  return (
    <g
      color={color}
      transform={`translate(${x - ARROW_OFFSET.x} ${y - ARROW_OFFSET.y}) rotate(${ARROW_ANGLE})`}
    >
      <path d={`M0 ${ARROW_SHAFT[0]}V${ARROW_SHAFT[1]}`} />
      <g fill="currentColor" stroke="none">
        <path d={roundedPolygon(ARROW_HEAD, ARROW_CORNER)} />
        <path d={roundedPolygon(ARROW_FLETCH, ARROW_CORNER)} />
      </g>
    </g>
  );
}
