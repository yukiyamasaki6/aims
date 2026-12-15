import { centeringOffset, FIGURE_LINE, FigureSvg } from "./figure-svg";
import {
  PRESET_TARGET_X_RATIO,
  PresetCard,
  presetCardHeight,
  STACK_STEP,
  standardCardTarget,
} from "./preset-card";

// history の項目の図。重ねたプリセットのカードの一覧(preset の項目の図と同じ重ね方)から、的で絞り込んで、カードを2枚、左へ横にずらして取り出している。
// 全て、プリセットの共通部品(`preset-card.tsx`)で、カードの枠と名前の線を描く(的は、取り出したカードにだけ描く)。隠れるのは、手前に描いた別のカードが上に重なる部分だけ(描画順だけで表現する)。取り出したスロットには、一覧のカードを描かない(空き)。
// 図の座標(viewBox 1536×1024)をそのまま使い、線の太さは12。最前面のカードの中心を x=0、その下端を y=0 として組み、最後に、図全体を viewBox の中央に置く。
// 一覧のスロット(手前から数える)の数。全て最前面と同じ大きさで、奥のスロットほど、1段ごとに左・上へ、カードの幅の STACK_STEP 倍ずつずれる。
const SLOTS = 12;
// 取り出すスロット(的で絞り込んだカード)。一覧の他のカードと同じ大きさで、左へ横にずらす。
const EXTRACTED = [2, 9];
// カードの幅(全てのスロットで同じ)と高さ
const CARD_WIDTH = 700;
const CARD_HEIGHT = presetCardHeight(CARD_WIDTH);
const STEP = { x: CARD_WIDTH * STACK_STEP.x, y: CARD_WIDTH * STACK_STEP.y };
// 取り出したカードが、直前の手前のスロットのカードの左の縁からはみ出す量(取り出したカードの幅に対する割合)。縦の位置は、そのスロットのまま(真横に取り出す)。
// 的の中心はカードの左端から幅の PRESET_TARGET_X_RATIO にあるので、的の中心と、手前のカードの左の縁との距離が、幅の TARGET_GAP になるように、その割合に TARGET_GAP を足す。
const TARGET_GAP = 0.15;
const PROTRUSION = PRESET_TARGET_X_RATIO + TARGET_GAP;

// 全てのカード(残るカードと、取り出したカード)を、手前のスロットから順に求める。取り出すスロットは隣り合わないので、直前の手前のスロットは、必ず一覧に残るカード。
const cards = Array.from({ length: SLOTS }, (_, j) => {
  const extracted = EXTRACTED.includes(j);
  const frontCenter = -STEP.x * (j - 1);
  return {
    j,
    extracted,
    center: extracted ? frontCenter - PROTRUSION * CARD_WIDTH : -STEP.x * j,
    top: -CARD_HEIGHT - STEP.y * j,
  };
});
// 描く順(奥のスロットから)。前後関係(重なる順序)は、スロットの順のまま。
const ORDER = [...cards].reverse();

// 図全体の範囲
const HALF = FIGURE_LINE / 2;
const { x: TRANSLATE_X, y: TRANSLATE_Y } = centeringOffset({
  left: Math.min(...cards.map((c) => c.center)) - CARD_WIDTH / 2,
  right: Math.max(...cards.map((c) => c.center)) + CARD_WIDTH / 2,
  top: Math.min(...cards.map((c) => c.top)) - HALF,
  bottom: HALF,
});

export function HistoryFigure() {
  return (
    <FigureSvg>
      <g transform={`translate(${TRANSLATE_X} ${TRANSLATE_Y})`}>
        {ORDER.map((card) => (
          <PresetCard
            key={card.j}
            x={card.center - CARD_WIDTH / 2}
            y={card.top}
            width={CARD_WIDTH}
            bookmark={false}
            target={card.extracted ? standardCardTarget() : undefined}
          />
        ))}
      </g>
    </FigureSvg>
  );
}
