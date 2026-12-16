import type { ReactNode } from "react";
import { FieldTarget } from "./field-target";
import { StandardTarget } from "./standard-target";
import { TargetTriple, TRIPLE_HEIGHT_RATIO } from "./target-triple";

// プリセットを表す、横長の角丸のカード(preset・cloud・teamShare・history・csv の項目の図で共通)。先頭の要素(的・距離の文字など。省略できる)、名前の線2本、上の辺の右寄りのしおり(省略できる)。
// 寸法は、幅widthから決まる(幅470のときの値に、widthの比を掛ける)。線の太さは、親の値のまま。
const PRESET_CARD_RATIO = 2.15;
export const presetCardHeight = (width: number) => width / PRESET_CARD_RATIO;
export const presetCardRadius = (width: number) => (40 * width) / 470;
// 的の外接の高さは、カードの縦の約73%。三つ目は的1つの半径がカードの縦の PRESET_TRIPLE_RADIUS 倍で、外接の高さはその TRIPLE_HEIGHT_RATIO 倍。他の的は、外接の高さ PRESET_TARGET_HEIGHT 倍に合わせる。
const PRESET_TRIPLE_RADIUS = 0.19;
const PRESET_TARGET_HEIGHT = PRESET_TRIPLE_RADIUS * TRIPLE_HEIGHT_RATIO;
// 先頭の的の中心の、カードの左端からの位置(幅に対する割合)
export const PRESET_TARGET_X_RATIO = 0.27;
// 重ねたカードの、1枚ごとのずれ(幅に対する割合。後ろのカードほど左・上へずれる)
export const STACK_STEP = { x: 30 / 600, y: 42 / 600 } as const;

// 先頭の要素を描く関数。中心(x, y)と、カードの縦(height)を受け取る。
export type PresetCardTarget = (at: {
  x: number;
  y: number;
  height: number;
}) => ReactNode;
// カードの先頭に置く的。大きさはカードの縦に対する割合(上の PRESET_TARGET_HEIGHT・PRESET_TRIPLE_RADIUS)。kは、親の拡大率の逆数(標準の的の線の太さを補正する)。
export const standardCardTarget =
  (k = 1): PresetCardTarget =>
  (at) => (
    <StandardTarget
      x={at.x}
      y={at.y}
      outer={(at.height * PRESET_TARGET_HEIGHT) / 2}
      k={k}
    />
  );
export const fieldCardTarget: PresetCardTarget = (at) => (
  <FieldTarget
    x={at.x}
    y={at.y}
    outer={(at.height * PRESET_TARGET_HEIGHT) / 2}
  />
);
export const tripleCardTarget: PresetCardTarget = (at) => (
  <TargetTriple x={at.x} y={at.y} radius={at.height * PRESET_TRIPLE_RADIUS} />
);

type PresetCardProps = {
  // 左上の座標と幅
  x: number;
  y: number;
  width: number;
  // しおりを描くか
  bookmark: boolean;
  // 先頭の要素を描く。中心(x, y)と、カードの縦(height)を受け取る。省略すると描かない。
  target?: PresetCardTarget;
};

// 名前の線。1本目の右端は、しおりの右端にそろい、2本目は1本目の0.6倍の長さ。
function nameLines(x: number, y: number, width: number) {
  const unit = width / 470;
  const left = x + width * 0.52;
  const right = x + width * 0.81 + 30 * unit;
  const first = y + presetCardHeight(width) * 0.54;
  const all = [
    { y: first, right },
    { y: first + 56 * unit, right: left + (right - left) * 0.6 },
  ];
  return all.map((l) => `M${left} ${l.y}H${l.right}`).join("");
}

export function PresetCard({ x, y, width, bookmark, target }: PresetCardProps) {
  const unit = width / 470;
  const height = presetCardHeight(width);
  const half = 30 * unit;
  const center = x + width * 0.81;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={presetCardRadius(width)}
        fill="var(--background)"
      />
      {bookmark ? (
        <path
          d={`M${center - half} ${y}H${center + half}V${y + 76 * unit}L${center} ${y + 62 * unit}L${center - half} ${y + 76 * unit}Z`}
          fill="currentColor"
        />
      ) : null}
      {target?.({
        x: x + width * PRESET_TARGET_X_RATIO,
        y: y + height / 2,
        height,
      })}
      <path d={nameLines(x, y, width)} />
    </g>
  );
}

// 重ねた3枚のカード。後ろの2枚は枠だけで、最前面のカードにだけ、しおり・先頭の要素・名前の線2本を描く。(x, y)は、いちばん後ろのカードの左上。
export function CardStack({ x, y, width, bookmark, target }: PresetCardProps) {
  const step = { x: width * STACK_STEP.x, y: width * STACK_STEP.y };
  return (
    <g>
      {[0, 1].map((i) => (
        <rect
          key={i}
          x={x + step.x * i}
          y={y + step.y * i}
          width={width}
          height={presetCardHeight(width)}
          rx={presetCardRadius(width)}
          fill="var(--background)"
        />
      ))}
      <PresetCard
        x={x + step.x * 2}
        y={y + step.y * 2}
        width={width}
        bookmark={bookmark}
        target={target}
      />
    </g>
  );
}
