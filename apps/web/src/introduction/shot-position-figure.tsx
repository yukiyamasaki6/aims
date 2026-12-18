import { FIGURE_CENTER, FigureSvg } from "./figure-svg";
import { StandardTarget } from "./standard-target";
import { BLACK, WHITE } from "./target-style";

// shotPosition の項目の図。中央に大きな的を置き、記録済みの2本の矢の穴と、中心から少しずれた当たった場所を指す十字(ポインター)を描く。
// 十字はアプリのポインターの見た目に合わせず、場所を指していることが伝わる形にする。
const TARGET_OUTER = 440;
// 十字の中心(的の中心からのずれ)・円の半径・十字の線の内端と外端
const POINTER = { dx: 60, dy: -50, radius: 56, inner: 36, outer: 96 } as const;
// 記録済みの矢の穴(的の中心からのずれ)。黒い点を白い縁で囲む。
const HOLES = [
  { dx: -100, dy: 110 },
  { dx: 150, dy: 180 },
] as const;
const HOLE_RADIUS = 24;
const HOLE_RIM = 36;

export function ShotPositionFigure() {
  const { x, y } = FIGURE_CENTER;
  const px = x + POINTER.dx;
  const py = y + POINTER.dy;
  return (
    <FigureSvg>
      <StandardTarget x={x} y={y} outer={TARGET_OUTER} />
      {HOLES.map(({ dx, dy }) => (
        <g key={`${dx},${dy}`} stroke="none">
          <circle cx={x + dx} cy={y + dy} r={HOLE_RIM} fill={WHITE} />
          <circle cx={x + dx} cy={y + dy} r={HOLE_RADIUS} fill={BLACK} />
        </g>
      ))}
      <circle cx={px} cy={py} r={POINTER.radius} />
      {[
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
      ].map(([ux, uy]) => (
        <line
          key={`${ux},${uy}`}
          x1={px + ux * POINTER.inner}
          y1={py + uy * POINTER.inner}
          x2={px + ux * POINTER.outer}
          y2={py + uy * POINTER.outer}
        />
      ))}
    </FigureSvg>
  );
}
