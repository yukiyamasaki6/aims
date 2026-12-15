import {
  FIGURE_CENTER,
  FIGURE_GAP,
  FIGURE_LINE,
  FIGURE_SIZE,
  FigureSvg,
} from "./figure-svg";
import {
  PERSON_BOTTOM,
  PERSON_COLORS,
  PERSON_TORSO_TOP,
  PersonMark,
} from "./person-mark";
import {
  CardStack,
  type PresetCardTarget,
  presetCardHeight,
  STACK_STEP,
  standardCardTarget,
  tripleCardTarget,
} from "./preset-card";

// teamShare の項目の図。重なる2つの輪(2つのチーム)の円周の上に人を置き、左右の輪の中に、記録のカードを重ねた一覧を置く。
// 上の交点に自分(塗りのない人)、下の交点に両方のチームにいる仲間、左右の輪の斜め上に各チームの仲間を置く。輪の線は、人の周り(隙間14)を切り欠く。
// 図の座標(viewBox 1536×1024)をそのまま使う。
const CENTER_X = FIGURE_CENTER.x;
const CENTER_Y = FIGURE_CENTER.y;
const mirror = (x: number) => CENTER_X * 2 - x;

// 2つの輪。中心の距離を直径より短くして、浅く重ねる。
const CIRCLE_RADIUS = 350;
const CIRCLE_DISTANCE = 540;
const CIRCLE_X = CENTER_X - CIRCLE_DISTANCE / 2;
// 輪の交点の、中心の高さからの距離
const CROSS = Math.sqrt(CIRCLE_RADIUS ** 2 - (CIRCLE_DISTANCE / 2) ** 2);

// 人は、拡大率scaleで拡大し、線の太さは逆数で補正して、図の座標で12にする。胴体(頭を含まない肩の形)の上下の中央を、輪の上の位置に置く。
// 胴体の上端と下端の中間の、頭の中心からの下向きの距離(拡大率1)
const PERSON_TORSO_MIDDLE = (PERSON_TORSO_TOP + PERSON_BOTTOM) / 2;
const SELF_SCALE = 1.792;
const MEMBER_SCALE = 1.152;
// 左の輪の仲間の位置の角度(度。右向きが0、時計回り)。右の輪は左右対称
const MEMBER_ANGLE = (215 * Math.PI) / 180;
const MEMBER_X = CIRCLE_X + CIRCLE_RADIUS * Math.cos(MEMBER_ANGLE);
const MEMBER_Y = CENTER_Y + CIRCLE_RADIUS * Math.sin(MEMBER_ANGLE);
const PEOPLE = [
  {
    id: "left",
    x: MEMBER_X,
    y: MEMBER_Y,
    scale: MEMBER_SCALE,
    fill: PERSON_COLORS[0].fill,
  },
  {
    id: "both",
    x: CENTER_X,
    y: CENTER_Y + CROSS,
    scale: MEMBER_SCALE,
    fill: PERSON_COLORS[1].fill,
  },
  {
    id: "right",
    x: mirror(MEMBER_X),
    y: MEMBER_Y,
    scale: MEMBER_SCALE,
    fill: PERSON_COLORS[2].fill,
  },
  // 自分は、塗りがなく、最前面に描くため、最後に置く。
  {
    id: "self",
    x: CENTER_X,
    y: CENTER_Y - CROSS,
    scale: SELF_SCALE,
    fill: undefined,
  },
];

// 一覧は、preset の項目の図と同じ重ね方。同じ大きさの3枚を、後ろへ左上にずらす。後ろの2枚は枠だけで、手前のカードにだけ、的と名前の線2本を描く。
const CARD_WIDTH = 406;
const CARD_HEIGHT = presetCardHeight(CARD_WIDTH);
// 左の一覧の外形の中心。高さは輪の中心(上下中央)。右の一覧の中心は左右対称
const LIST = { x: CIRCLE_X - 62, y: CENTER_Y };

const LISTS = [
  { id: "left", x: LIST.x, target: standardCardTarget() },
  { id: "right", x: mirror(LIST.x), target: tripleCardTarget },
];

// 人を描く。lineは、図の座標での線の太さ。
function ScaledPerson({
  person,
  fill,
  line = FIGURE_LINE,
}: {
  person: { x: number; y: number; scale: number };
  fill?: string;
  line?: number;
}) {
  const { x, y, scale } = person;
  const head = y - PERSON_TORSO_MIDDLE * scale;
  return (
    <g
      transform={`translate(${x} ${head}) scale(${scale})`}
      strokeWidth={line / scale}
    >
      <PersonMark x={0} y={0} fill={fill} />
    </g>
  );
}

// 重ねた3枚のカードの一覧。(x, 輪の中心の高さ)が、3枚の外形の中心。
function CardList({ x, target }: { x: number; target: PresetCardTarget }) {
  const stepX = CARD_WIDTH * STACK_STEP.x;
  const stepY = CARD_WIDTH * STACK_STEP.y;
  return (
    <CardStack
      x={x - (CARD_WIDTH + stepX * 2) / 2}
      y={LIST.y - (CARD_HEIGHT + stepY * 2) / 2}
      width={CARD_WIDTH}
      bookmark={false}
      target={target}
    />
  );
}

export function TeamShareFigure() {
  const area = { x: 0, y: 0, ...FIGURE_SIZE };
  return (
    <FigureSvg>
      <mask id="team-share-figure-mask" maskUnits="userSpaceOnUse" {...area}>
        <rect {...area} fill="white" stroke="none" />
        {/* 人の外形を、線の太さに両側の隙間(FIGURE_GAP)を足した太さで抜く */}
        <g stroke="black" fill="black">
          {PEOPLE.map((person) => (
            <ScaledPerson
              key={person.id}
              person={person}
              line={FIGURE_LINE + FIGURE_GAP * 2}
            />
          ))}
        </g>
      </mask>
      <g mask="url(#team-share-figure-mask)">
        {[CIRCLE_X, mirror(CIRCLE_X)].map((cx) => (
          <circle key={cx} cx={cx} cy={CENTER_Y} r={CIRCLE_RADIUS} />
        ))}
      </g>
      {LISTS.map((list) => (
        <CardList key={list.id} x={list.x} target={list.target} />
      ))}
      {PEOPLE.map((person) => (
        <ScaledPerson key={person.id} person={person} fill={person.fill} />
      ))}
    </FigureSvg>
  );
}
