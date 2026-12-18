import type { ReactNode } from "react";
import { ArrowMark } from "./arrow-mark";
import { FIGURE_LINE, FigureSvg } from "./figure-svg";
import {
  presetCardHeight,
  presetCardRadius,
  standardCardTarget,
} from "./preset-card";

// aggregateInput の項目の図。射数のカードと合計のカードを、csv の図のように別々の角度に傾けて一部を重ね、2枚のカードそれぞれの右上の角に、これだけで記録が済むことを表す緑の丸とチェックを置く。
// 射数のカード(左上): 的は置かず、矢・「−」・射数・「＋」を横に並べる。合計のカード(右下。上に重ねる): 左に10点的、右に Σ と合計。
// 座標はviewBox(1536×1024)のまま。線の太さは12(チェックも同じ)。数字はこの図の主役なので、他の図の文字より大きくする。文字は、他の図の文字と同じく、ページのフォントを継承して `<text>` で描く。
// カードの中身は、カードの中心を原点とする座標で置き、カードごと傾ける。重なりで隠れるのは、射数のカードの右下の、中身の無い部分だけ。
const CARD_WIDTH = 880;
const CARD_HEIGHT = presetCardHeight(CARD_WIDTH);
const COUNT_CARD = { x: 540, y: 357, angle: -7 };
const TOTAL_CARD = { x: 840, y: 677, angle: 6 };
// 数字の大きさと、数字の高さ(縦の中央に置くために使う)
const FONT_SIZE = 170;
const DIGIT_HEIGHT = FONT_SIZE * 0.71;
// 射数のカードの射数と、合計のカードの合計(10点×36射)
const COUNT_TEXT = "36";
const TOTAL_TEXT = "360";
// 射数のカードの中身の横の位置(中心。カードの中心から): 矢、「−」、射数、「＋」。矢は ARROW_SCALE 倍に拡大する。
const COUNT_ROW = { arrow: -285, minus: -145, number: 60, plus: 280 };
const ARROW_SCALE = 1.3;
// 「−」「＋」のボタン(角丸の正方形)。一辺、角丸の半径、記号の半分の長さ。
const BUTTON = { size: 96, radius: 24, mark: 24 };
// 合計のカードの中身の横の位置(カードの中心から): 的の中心、Σの中心、合計の左端。的は、大きな合計が入るように、ほかの図のカードより左に寄せる。
const TOTAL_ROW = { target: -230, sigma: -5, number: 85 };
// Σ(中心からの、横の半分・縦の半分、上下の端の折り返しの長さ)
const SIGMA = { halfWidth: 45, halfHeight: 58, tip: 18 };
// 緑の丸とチェック。2枚のカードそれぞれの一部として、カードの中心を原点とする座標で置き、カードと一緒に傾ける。丸の中心は、カードの右上の角丸の弧の中央に置き、数字とボタンには重ねない。丸の内側は背景色で塗り、カードの線を隠す。丸は、チェックが抜ける右上(GAP_FROM〜GAP_TO 度。右が0度、時計回り)を開ける。
const CORNER_RADIUS = presetCardRadius(CARD_WIDTH);
const DONE = {
  x: CARD_WIDTH / 2 - CORNER_RADIUS * (1 - Math.SQRT1_2),
  y: -CARD_HEIGHT / 2 + CORNER_RADIUS * (1 - Math.SQRT1_2),
  radius: 55,
};
const DONE_GREEN = "#3DAA35";
const GAP_FROM = -62;
const GAP_TO = -18;
// チェックの左の端、谷、右の端(丸の半径を1とする)
const CHECK = [
  [-0.5, 0],
  [-0.08, 0.42],
  [0.93, -0.76],
] as const;

function Tilted({
  card,
  children,
}: {
  card: { x: number; y: number; angle: number };
  children: ReactNode;
}) {
  return (
    <g transform={`translate(${card.x} ${card.y}) rotate(${card.angle})`}>
      <rect
        x={-CARD_WIDTH / 2}
        y={-CARD_HEIGHT / 2}
        width={CARD_WIDTH}
        height={CARD_HEIGHT}
        rx={CORNER_RADIUS}
        fill="var(--background)"
      />
      {children}
    </g>
  );
}

function Button({ x, plus }: { x: number; plus: boolean }) {
  const { size, radius, mark } = BUTTON;
  return (
    <g>
      <rect
        x={x - size / 2}
        y={-size / 2}
        width={size}
        height={size}
        rx={radius}
        fill="none"
      />
      <path
        d={`M${x - mark} 0H${x + mark}${plus ? `M${x} ${-mark}V${mark}` : ""}`}
      />
    </g>
  );
}

function Sigma({ x }: { x: number }) {
  const { halfWidth: w, halfHeight: h, tip } = SIGMA;
  return (
    <path
      fill="none"
      d={`M${x + w} ${-h + tip}V${-h}H${x - w}L${x + w * 0.2} 0L${x - w} ${h}H${x + w}V${h - tip}`}
    />
  );
}

function Done() {
  const { x, y, radius: r } = DONE;
  const at = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${x + r * Math.cos(a)} ${y + r * Math.sin(a)}`;
  };
  return (
    <g stroke={DONE_GREEN} strokeWidth={FIGURE_LINE}>
      <circle cx={x} cy={y} r={r} fill="var(--background)" stroke="none" />
      <path d={`M${at(GAP_TO)}A${r} ${r} 0 1 1 ${at(GAP_FROM)}`} />
      <path
        d={`M${CHECK.map(([dx, dy]) => `${x + dx * r} ${y + dy * r}`).join("L")}`}
      />
    </g>
  );
}

export function AggregateInputFigure() {
  return (
    <FigureSvg>
      <g fontSize={FONT_SIZE} fontWeight={400}>
        <Tilted card={COUNT_CARD}>
          <g
            transform={`translate(${COUNT_ROW.arrow} 0) scale(${ARROW_SCALE})`}
            strokeWidth={FIGURE_LINE / ARROW_SCALE}
          >
            <ArrowMark x={0} y={0} />
          </g>
          <Button x={COUNT_ROW.minus} plus={false} />
          <text
            x={COUNT_ROW.number}
            y={DIGIT_HEIGHT / 2}
            textAnchor="middle"
            fill="currentColor"
            stroke="none"
          >
            {COUNT_TEXT}
          </text>
          <Button x={COUNT_ROW.plus} plus />
          <Done />
        </Tilted>
        <Tilted card={TOTAL_CARD}>
          {standardCardTarget()({
            x: TOTAL_ROW.target,
            y: 0,
            height: CARD_HEIGHT,
          })}
          <Sigma x={TOTAL_ROW.sigma} />
          <text
            x={TOTAL_ROW.number}
            y={DIGIT_HEIGHT / 2}
            fill="currentColor"
            stroke="none"
          >
            {TOTAL_TEXT}
          </text>
          <Done />
        </Tilted>
      </g>
    </FigureSvg>
  );
}
