import { ARROW_HEIGHT, ArrowMark } from "./arrow-mark";
import { FieldTarget } from "./field-target";
import { FIGURE_LINE, FIGURE_SIZE, FigureSvg } from "./figure-svg";
import { StandardTarget } from "./standard-target";
import { TargetMark } from "./target-mark";
import { TargetTriple, TRIPLE_HEIGHT_RATIO } from "./target-triple";

// setup の項目の図。記録の設定のフォームを表す。上の行に距離(18m・25m・50m・70m。50mは選択の枠)、中の行に的(10点的・6点的(選択の枠)・3つ目の6点的・フィールド的)、下の行に矢の本数(3本(選択の枠)・6本)を、4つの列に揃えて並べ、行の間に灰色の線を1本ずつ引く。
// 構成: Distances(距離の文字と選択の枠)・Targets(的4つと選択の枠)・Arrows(矢9本と選択の枠)・行の間の灰色の線2本。位置は、列の中心(COLUMNS)と行の中心(ROW_*。枠の大きさと行の間隔から導く)から決める。
// 座標はviewBox(1536×1024)のまま。線の太さは12。4つの列の中心は、横に等間隔。
const COLUMNS = [225, 600, 975, 1350];
// 的の大きさ(外接の高さ)。4つで同じ。
const TARGET_SIZE = 200;
const TARGET_RADIUS = TARGET_SIZE / 2;
// 的1つの半径(3つ目の6点的。外接の高さがTARGET_SIZEになる)。外接の高さは、的1つの半径の TRIPLE_HEIGHT_RATIO 倍(アプリの配置)。
const TRIPLE_RADIUS = TARGET_SIZE / TRIPLE_HEIGHT_RATIO;
// 距離の文字。アプリの距離の表示(`preset-info.tsx`の`DistanceInfo`)と同じフォント(ページのフォントを継承)・同じ太さ(標準)で、`<text>`で描く。大きさ(フォントの大きさ)から、数字の高さと、選択の枠の幅(「50m」の幅の実測値÷フォントの大きさ=DISTANCE_WIDTH)を導く。
const FONT_SIZE = 100;
const DIGIT_HEIGHT = FONT_SIZE * 0.71;
const DISTANCE_WIDTH = 2.15 * FONT_SIZE;
// 選択の枠: 中身の見た目の外縁から、枠の線の中心までの距離。角丸の半径は、3つの枠で同じ。
const FRAME_PAD = 40;
const FRAME_RADIUS = 55;
// 矢(`arrow-mark.tsx`)の行の高さは、傾けた矢の外接の高さ ARROW_HEIGHT。並ぶ間隔は ARROW_PITCH で、右端の矢が灰色の線の右端を越えない値にする。
const ARROW_PITCH = 95;
// 行の間(各行の外縁どうしの間隔)は ROW_GAP で、灰色の線は、その中央に引く。行の外縁の高さは、枠の高さ(線の中心の位置)に線の太さを足した値(TEXT_ROW・TARGET_ROW・ARROW_ROW)。
const ROW_GAP = 100;
const TEXT_FRAME_HEIGHT = DIGIT_HEIGHT + FRAME_PAD * 2;
const TARGET_FRAME_SIZE = TARGET_SIZE + FRAME_PAD * 2;
const ARROW_FRAME_HEIGHT = ARROW_HEIGHT + FRAME_PAD * 2;
const TEXT_ROW = TEXT_FRAME_HEIGHT + FIGURE_LINE;
const TARGET_ROW = TARGET_FRAME_SIZE + FIGURE_LINE;
const ARROW_ROW = ARROW_FRAME_HEIGHT + FIGURE_LINE;
// 3つの行と行の間を合わせた高さを、viewBoxの縦の中央に置く。各行の中心の高さを、上から求める。
const CONTENT_HEIGHT = TEXT_ROW + TARGET_ROW + ARROW_ROW + ROW_GAP * 2;
const TOP = (FIGURE_SIZE.height - CONTENT_HEIGHT) / 2;
const ROW_TEXT = TOP + TEXT_ROW / 2;
const ROW_TARGET = ROW_TEXT + TEXT_ROW / 2 + ROW_GAP + TARGET_ROW / 2;
const ROW_ARROW = ROW_TARGET + TARGET_ROW / 2 + ROW_GAP + ARROW_ROW / 2;
const SEPARATORS = [
  ROW_TEXT + TEXT_ROW / 2 + ROW_GAP / 2,
  ROW_TARGET + TARGET_ROW / 2 + ROW_GAP / 2,
];
// 矢の枠は、1列目と2列目にまたがり、左右の端は、的の枠の外縁(列の中心 ± 枠の大きさの半分)にそろえる。
const FRAME_HALF = TARGET_ROW / 2;
const ARROW_FRAME = {
  left: COLUMNS[0] - FRAME_HALF,
  right: COLUMNS[1] + FRAME_HALF,
};
// 灰色の線の、左右の端(外縁)。矢の枠の左端と、それに対して鏡像の位置。
const SEPARATOR_LEFT = ARROW_FRAME.left;
const SEPARATOR_RIGHT = FIGURE_SIZE.width - SEPARATOR_LEFT;
// 灰色の線は、図の線の色に不透明度を掛けた色
const SEPARATOR_OPACITY = 0.3;
const SEPARATOR_WIDTH = 6;

const DISTANCES = ["18m", "25m", "50m", "70m"];
const SELECTED_DISTANCE = 2;

// 角丸の枠(線の中心の位置で指定)
function Frame({
  cx,
  cy,
  width,
  height,
}: {
  cx: number;
  cy: number;
  width: number;
  height: number;
}) {
  return (
    <rect
      x={cx - width / 2}
      y={cy - height / 2}
      width={width}
      height={height}
      rx={FRAME_RADIUS}
    />
  );
}

function Distances() {
  return (
    <g>
      <g
        fill="currentColor"
        stroke="none"
        fontSize={FONT_SIZE}
        fontWeight={400}
      >
        {DISTANCES.map((text, i) => (
          <text
            key={text}
            x={COLUMNS[i]}
            y={ROW_TEXT + DIGIT_HEIGHT / 2}
            textAnchor="middle"
          >
            {text}
          </text>
        ))}
      </g>
      <Frame
        cx={COLUMNS[SELECTED_DISTANCE]}
        cy={ROW_TEXT}
        width={DISTANCE_WIDTH + FRAME_PAD * 2}
        height={TEXT_FRAME_HEIGHT}
      />
    </g>
  );
}

function Targets() {
  return (
    <g>
      <StandardTarget x={COLUMNS[0]} y={ROW_TARGET} outer={TARGET_RADIUS} />
      <TargetMark
        variant="six"
        x={COLUMNS[1]}
        y={ROW_TARGET}
        radius={TARGET_RADIUS}
      />
      <Frame
        cx={COLUMNS[1]}
        cy={ROW_TARGET}
        width={TARGET_FRAME_SIZE}
        height={TARGET_FRAME_SIZE}
      />
      <TargetTriple x={COLUMNS[2]} y={ROW_TARGET} radius={TRIPLE_RADIUS} />
      <FieldTarget x={COLUMNS[3]} y={ROW_TARGET} outer={TARGET_RADIUS} />
    </g>
  );
}

// 矢の並び。枠つきの3本は1列目と2列目の中央、枠のない6本は3列目と4列目の中央に、等間隔で置く。
const ARROW_GROUPS = [
  { count: 3, center: (ARROW_FRAME.left + ARROW_FRAME.right) / 2 },
  { count: 6, center: (COLUMNS[2] + COLUMNS[3]) / 2 },
].map(({ count, center }) => ({
  id: `arrows-${count}`,
  xs: Array.from(
    { length: count },
    (_, i) => center + (i - (count - 1) / 2) * ARROW_PITCH,
  ),
}));

function Arrows() {
  return (
    <g>
      {ARROW_GROUPS.map(({ id, xs }) => (
        <g key={id}>
          {xs.map((x) => (
            <ArrowMark key={x} x={x} y={ROW_ARROW} />
          ))}
        </g>
      ))}
      <Frame
        cx={(ARROW_FRAME.left + ARROW_FRAME.right) / 2}
        cy={ROW_ARROW}
        width={ARROW_FRAME.right - ARROW_FRAME.left - FIGURE_LINE}
        height={ARROW_FRAME_HEIGHT}
      />
    </g>
  );
}

export function SetupFigure() {
  return (
    <FigureSvg>
      <path
        d={SEPARATORS.map(
          (y) =>
            `M${SEPARATOR_LEFT + SEPARATOR_WIDTH / 2} ${y}H${SEPARATOR_RIGHT - SEPARATOR_WIDTH / 2}`,
        ).join("")}
        strokeWidth={SEPARATOR_WIDTH}
        strokeOpacity={SEPARATOR_OPACITY}
      />
      <Distances />
      <Targets />
      <Arrows />
    </FigureSvg>
  );
}
