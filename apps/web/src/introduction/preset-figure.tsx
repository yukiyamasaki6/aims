import { ArrowheadMarker } from "./arrowhead-marker";
import {
  centeringOffset,
  FIGURE_GAP,
  FIGURE_LINE,
  FigureSvg,
} from "./figure-svg";
import {
  PHONE_HEIGHT as PHONE_BASE_HEIGHT,
  PHONE_WIDTH as PHONE_BASE_WIDTH,
  PHONE_SCREEN_CENTER,
  PhoneFrame,
} from "./phone-frame";
import {
  CardStack,
  presetCardHeight,
  STACK_STEP,
  tripleCardTarget,
} from "./preset-card";
import { TargetTriple } from "./target-triple";

// preset の項目の図。左の重なったカード(保存したプリセット。しおりと、的と、名前の線2本)から、右のスマホ(選んだプリセットで始まる)へ、まっすぐな矢印が1本向かう。
// 矢印は、最前面のカードの縦の中央の高さで、両端と周りの要素との隙間は14。スマホの縦の中央も、同じ高さにそろえる。
// 絵は基底の座標で描き、図全体を拡大率Kで拡大する。線の太さは、拡大率の逆数で補正して、図の座標で12にする。
const K = 1.25;
const LINE = FIGURE_LINE / K;
// 矢印の端と、周りの要素との隙間は、図の座標で14。端から周りの要素の線の中心までは、隙間に線の太さを足した距離にする。
const REACH = (FIGURE_GAP + FIGURE_LINE) / K;

// 重なった3枚のカード(`CardStack`)。いちばん後ろのカードの左上を原点とし、最前面のカードは、2段ぶん(STACK_STEP の2倍)ずれる。
const CARD_WIDTH = 600;
const CARD_HEIGHT = presetCardHeight(CARD_WIDTH);
const FRONT = {
  x: CARD_WIDTH * STACK_STEP.x * 2,
  y: CARD_WIDTH * STACK_STEP.y * 2,
};
const ARROW_Y = FRONT.y + CARD_HEIGHT / 2;
const ARROW_LENGTH = 120;
const ARROW_START_X = FRONT.x + CARD_WIDTH + REACH;
const ARROW_END_X = ARROW_START_X + ARROW_LENGTH;

// スマホ(cloud・offline と同じ PhoneFrame。寸法は、PhoneFrame の基準(幅・高さ)の PHONE_SCALE 倍)。
const PHONE_SCALE = 1.8;
const PHONE_WIDTH = PHONE_BASE_WIDTH * PHONE_SCALE;
const PHONE_HEIGHT = PHONE_BASE_HEIGHT * PHONE_SCALE;
const PHONE_X = ARROW_END_X + REACH;
const PHONE_Y = ARROW_Y - PHONE_HEIGHT / 2;
// スマホの中の的(cloud・offline と同じ中心。三角三つ目が、画面に収まる大きさ。radiusは、3つの的それぞれの半径)
const PHONE_TARGET = {
  x: PHONE_X + PHONE_SCREEN_CENTER.x * PHONE_SCALE,
  y: PHONE_Y + PHONE_SCREEN_CENTER.y * PHONE_SCALE,
  radius: 22 * PHONE_SCALE,
};

// 図の範囲(基底の座標)を、viewBoxの中央に置く。
const { x: TRANSLATE_X, y: TRANSLATE_Y } = centeringOffset(
  {
    left: -LINE / 2,
    right: PHONE_X + PHONE_WIDTH + LINE / 2,
    top: Math.min(0, PHONE_Y) - LINE / 2,
    bottom: Math.max(FRONT.y + CARD_HEIGHT, PHONE_Y + PHONE_HEIGHT) + LINE / 2,
  },
  K,
);

export function PresetFigure() {
  return (
    <FigureSvg>
      <defs>
        <ArrowheadMarker id="preset-figure-arrowhead" k={K} />
      </defs>
      <g
        transform={`translate(${TRANSLATE_X} ${TRANSLATE_Y}) scale(${K})`}
        strokeWidth={LINE}
      >
        <CardStack
          x={0}
          y={0}
          width={CARD_WIDTH}
          bookmark
          target={tripleCardTarget}
        />
        <PhoneFrame x={PHONE_X} y={PHONE_Y} scale={PHONE_SCALE}>
          <TargetTriple
            x={PHONE_TARGET.x}
            y={PHONE_TARGET.y}
            radius={PHONE_TARGET.radius}
          />
        </PhoneFrame>
        <path
          d={`M${ARROW_START_X} ${ARROW_Y}H${ARROW_END_X}`}
          markerEnd="url(#preset-figure-arrowhead)"
        />
      </g>
    </FigureSvg>
  );
}
