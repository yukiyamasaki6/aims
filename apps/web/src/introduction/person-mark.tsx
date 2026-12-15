// 人(頭の円と肩)。teamRecord・teamShare の項目の図で共通。(x, y)は頭の中心。塗りは fill(省略すると塗らない)。線の太さは、親の値のまま。
export const PERSON_HEAD_RADIUS = 37;
// 肩の左右の半分の幅。肩の上端・側面の下端(角の丸みの始まり)・下の辺の、頭の中心からの下向きの距離
export const PERSON_HALF_WIDTH = 70;
export const PERSON_TORSO_TOP = 37;
export const PERSON_SIDE_BOTTOM = 90;
export const PERSON_BOTTOM = 102;
// 肩の曲線(上が丸い)の制御点(肩の中心から横・頭の中心から下向きの距離)
const SHOULDER_CONTROL = { x: 40, y: 58 };
// 肩の下の角の丸みの半径
const CORNER = PERSON_BOTTOM - PERSON_SIDE_BOTTOM;
// 人を区別する色。塗りは fill、同じ人の矢は同じ色相の濃い color。
export const PERSON_COLORS = [
  { color: "#136FBB", fill: "#88C9FC" },
  { color: "#E5761C", fill: "#FEC979" },
  { color: "#7CA437", fill: "#C5DCA0" },
] as const;

// 肩の形(頭の中心からの座標)。上が丸く、下の角を小さく丸める。
const bodyPath = (x: number, y: number) => {
  const left = x - PERSON_HALF_WIDTH;
  const right = x + PERSON_HALF_WIDTH;
  const side = y + PERSON_SIDE_BOTTOM;
  const bottom = y + PERSON_BOTTOM;
  const top = y + PERSON_TORSO_TOP;
  return `M${left} ${side}C${left} ${y + SHOULDER_CONTROL.y} ${x - SHOULDER_CONTROL.x} ${top} ${x} ${top}C${x + SHOULDER_CONTROL.x} ${top} ${right} ${y + SHOULDER_CONTROL.y} ${right} ${side}Q${right} ${bottom} ${right - CORNER} ${bottom}H${left + CORNER}Q${left} ${bottom} ${left} ${side}Z`;
};

export function PersonMark({
  x,
  y,
  fill,
}: {
  x: number;
  y: number;
  fill?: string;
}) {
  return (
    <g fill={fill}>
      <path d={bodyPath(x, y)} />
      <circle cx={x} cy={y} r={PERSON_HEAD_RADIUS} />
    </g>
  );
}
