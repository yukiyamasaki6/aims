import { ArrowheadMarker } from "./arrowhead-marker";
import {
  centeringOffset,
  FIGURE_GAP,
  FIGURE_LINE,
  FigureSvg,
} from "./figure-svg";
import {
  fieldCardTarget,
  PresetCard,
  type PresetCardTarget,
  presetCardHeight,
  standardCardTarget,
  tripleCardTarget,
} from "./preset-card";

// csv の項目の図。左の、傾けて重ねた記録のカード3枚(的がフィールド的・標準の的・3つ目の6点的の3種類)から、右へ矢印が向かい、右の、「CSV」のラベル付きの書類(折り角と、2×2の表)につながる。
// 構成: TiltedCard 3枚・矢印・書類(折り角・表・ラベル)。設計の座標で描き、全体を拡大率Kで拡大して、viewBoxの中央に置く。線の太さは、拡大率の逆数で補正して、図の座標で12にする。
const K = 1.1;
const LINE = FIGURE_LINE / K;
// 矢印の端と、周りの要素との隙間は、図の座標で14。端から周りの要素の線の中心までは、隙間に線の太さを足した距離にする。
const REACH = (FIGURE_GAP + FIGURE_LINE) / K;

// カード(3枚とも同じ大きさ。しおりなし)。中心と傾き(度。時計回りが正)。重なりは、上のカードを後に描く。
const CARD_WIDTH = 470;
const CARD_HEIGHT = presetCardHeight(CARD_WIDTH);
const CARDS = {
  top: { x: 318, y: 352, angle: -13 },
  middle: { x: 452, y: 532, angle: 9 },
  bottom: { x: 322, y: 735, angle: -5 },
} as const;
// 的は、カードの中に、枠なしで置く。3枚で別々の3種類(上から、フィールド的・標準の的・3つ目の6点的)。大きさは、他の図のカード(preset・cloud・teamShare・history)と同じ、カードの縦に対する割合。

function TiltedCard({
  card,
  target,
}: {
  card: { x: number; y: number; angle: number };
  target: PresetCardTarget;
}) {
  return (
    <g transform={`rotate(${card.angle} ${card.x} ${card.y})`}>
      <PresetCard
        x={card.x - CARD_WIDTH / 2}
        y={card.y - CARD_HEIGHT / 2}
        width={CARD_WIDTH}
        bookmark={false}
        target={target}
      />
    </g>
  );
}

// 書類(角丸の矩形。右上は折り角)。折り角は、右上を斜めに切り、折った部分の輪郭を描く。
const DOC = { x0: 895, y0: 262, x1: 1365, y1: 775, radius: 45, fold: 150 };
const DOC_OUTLINE = `M${DOC.x0 + DOC.radius} ${DOC.y0}H${DOC.x1 - DOC.fold}L${DOC.x1} ${DOC.y0 + DOC.fold}V${DOC.y1 - DOC.radius}Q${DOC.x1} ${DOC.y1} ${DOC.x1 - DOC.radius} ${DOC.y1}H${DOC.x0 + DOC.radius}Q${DOC.x0} ${DOC.y1} ${DOC.x0} ${DOC.y1 - DOC.radius}V${DOC.y0 + DOC.radius}Q${DOC.x0} ${DOC.y0} ${DOC.x0 + DOC.radius} ${DOC.y0}Z`;
const DOC_FOLD = `M${DOC.x1 - DOC.fold} ${DOC.y0}V${DOC.y0 + DOC.fold - 30}Q${DOC.x1 - DOC.fold} ${DOC.y0 + DOC.fold} ${DOC.x1 - DOC.fold + 30} ${DOC.y0 + DOC.fold}H${DOC.x1}`;
// 「CSV」のラベル(書類の左の縁にかかる)。文字は、他の図の文字(setup-figure)と同じく、ページのフォントを継承して `<text>` で描く。大きさ(フォントの大きさ)から、大文字の高さ(CAP_HEIGHT)を導いて、縦の中央に置く。
// 書類の中の余白(全て線の中心から線の中心まで): ラベルの上(書類の上の縁から)・右(折り返しの左の縁から)・左へのはみ出し(書類の左の縁から)・下(表の枠の上まで)と、表の枠の左・右・下(書類の輪郭から)。
const MARGIN = 55;
const LABEL = {
  x: DOC.x0 - MARGIN,
  y: DOC.y0 + MARGIN,
  width: DOC.x1 - DOC.fold - MARGIN - (DOC.x0 - MARGIN),
  height: 155,
  radius: 42,
};
// ラベルの文字は、ファイル形式の名前(翻訳しない)。
const LABEL_TEXT = "CSV";
const LABEL_GREEN = "#138A4C";
const FONT_SIZE = 110;
const CAP_HEIGHT = FONT_SIZE * 0.71;

// 2×2の表(角丸の枠と、中の格子の線)。枠の左・右・下の余白(書類の輪郭の線の中心から、枠の線の中心まで)と、上の余白(ラベルの下の縁の線の中心から、枠の線の中心まで)を、全て同じ MARGIN にする。
const TABLE = {
  x: DOC.x0 + MARGIN,
  y: LABEL.y + LABEL.height + MARGIN,
  width: DOC.x1 - DOC.x0 - MARGIN * 2,
  height: DOC.y1 - (LABEL.y + LABEL.height) - MARGIN * 2,
  radius: 18,
};

// 矢印(最前面のカードの右の縁から、書類の左の縁まで。両端の隙間は REACH)。始点は、矢印と同じ高さでの、カードの右の縁の位置から測る。
const ARROW_Y = 550;
const rightEdgeX = (card: { x: number; y: number; angle: number }) => {
  const a = (card.angle * Math.PI) / 180;
  const t = (ARROW_Y - card.y - (CARD_WIDTH / 2) * Math.sin(a)) / Math.cos(a);
  return card.x + (CARD_WIDTH / 2) * Math.cos(a) - t * Math.sin(a);
};
const ARROW = {
  y: ARROW_Y,
  x0: rightEdgeX(CARDS.middle) + REACH,
  x1: DOC.x0 - REACH,
};

// 図の範囲(設計の座標。線の太さは含めない)は、傾けた3枚のカードの角と書類の外接。これを、viewBoxの中央に置く。
const cardCorners = (card: { x: number; y: number; angle: number }) => {
  const a = (card.angle * Math.PI) / 180;
  return [-1, 1].flatMap((sx) =>
    [-1, 1].map((sy) => {
      const dx = (sx * CARD_WIDTH) / 2;
      const dy = (sy * CARD_HEIGHT) / 2;
      return {
        x: card.x + dx * Math.cos(a) - dy * Math.sin(a),
        y: card.y + dx * Math.sin(a) + dy * Math.cos(a),
      };
    }),
  );
};
const CORNERS = Object.values(CARDS).flatMap(cardCorners);
const BOX = {
  left: Math.min(...CORNERS.map((p) => p.x)),
  top: Math.min(DOC.y0, ...CORNERS.map((p) => p.y)),
  right: DOC.x1,
  bottom: Math.max(DOC.y1, ...CORNERS.map((p) => p.y)),
};
const { x: TRANSLATE_X, y: TRANSLATE_Y } = centeringOffset(BOX, K);

export function CsvFigure() {
  return (
    <FigureSvg>
      <defs>
        <ArrowheadMarker id="csv-figure-arrowhead" k={K} />
      </defs>
      <g
        transform={`translate(${TRANSLATE_X} ${TRANSLATE_Y}) scale(${K})`}
        strokeWidth={LINE}
      >
        <TiltedCard card={CARDS.top} target={fieldCardTarget} />
        <TiltedCard card={CARDS.bottom} target={tripleCardTarget} />
        <TiltedCard card={CARDS.middle} target={standardCardTarget(1 / K)} />
        <path
          d={`M${ARROW.x0} ${ARROW.y}H${ARROW.x1}`}
          markerEnd="url(#csv-figure-arrowhead)"
        />
        <path d={DOC_OUTLINE} fill="var(--background)" />
        <path d={DOC_FOLD} />
        <rect
          x={TABLE.x}
          y={TABLE.y}
          width={TABLE.width}
          height={TABLE.height}
          rx={TABLE.radius}
        />
        <path
          d={`M${TABLE.x + TABLE.width / 2} ${TABLE.y}V${TABLE.y + TABLE.height}M${TABLE.x} ${TABLE.y + TABLE.height / 2}H${TABLE.x + TABLE.width}`}
        />
        <rect
          x={LABEL.x}
          y={LABEL.y}
          width={LABEL.width}
          height={LABEL.height}
          rx={LABEL.radius}
          fill={LABEL_GREEN}
        />
        <text
          x={LABEL.x + LABEL.width / 2}
          y={LABEL.y + LABEL.height / 2 + CAP_HEIGHT / 2}
          textAnchor="middle"
          fill="#FFFFFF"
          stroke="none"
          fontSize={FONT_SIZE}
          fontWeight={700}
        >
          {LABEL_TEXT}
        </text>
      </g>
    </FigureSvg>
  );
}
