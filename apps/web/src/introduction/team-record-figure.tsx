import { ArrowMark } from "./arrow-mark";
import {
  centeringOffset,
  FIGURE_GAP,
  FIGURE_LINE,
  FIGURE_SIZE,
  FigureSvg,
} from "./figure-svg";
import {
  PERSON_COLORS,
  PERSON_HALF_WIDTH,
  PERSON_HEAD_RADIUS,
  PERSON_SIDE_BOTTOM,
  PersonMark,
} from "./person-mark";
import { presetCardRadius } from "./preset-card";

// teamRecord の項目の図。見出しの線2本を持つ記録表に、3人の矢を色を分けて2行に並べ、表の右上(見出しの右の空いた所)に同じ色の3人を重ねる。
// 表は、人の周り(隙間14)と、人と人の間を切り欠く。
// 絵は設計の座標で描き、全体を拡大率Kで拡大して、viewBoxの中央に置く。線の太さは、拡大率の逆数で補正して、図の座標で12にする。
const K = 1.3;
const LINE = FIGURE_LINE / K;

// 記録表。上から見出し、2つの行。左の列は行の見出しで空にする。
const CARD = { x: 312, y: 266, width: 916, height: 528 };
const HEADER_BOTTOM = 467;
const ROW_DIVIDER = 620;
const LABEL_RIGHT = 452;
// 見出しの線(2本目は1本目の0.6倍の長さ。`preset-card.tsx`の名前の線と同じ)
const TITLE = { x: 385, width: 265, first: 346, second: 400 };

// 矢の列と行の中心。列はマスの中央より左に寄せる。
const ARROW_COLUMNS = [593, 834, 1075];
const ARROW_ROWS = [543, 695];

// 人。中央の人を手前にした三角に並べ、表の上の線と右の線から同じ幅(40)だけ外へ出し、列の順(左から)と色をそろえる。(x, y)は頭の中心。矢は color、人の塗りは同じ色相の淡い fill。
const PEOPLE = [
  { x: 982, y: 263, ...PERSON_COLORS[0] },
  { x: 1090, y: 297, ...PERSON_COLORS[1] },
  { x: 1198, y: 263, ...PERSON_COLORS[2] },
];
// 図全体の範囲(表の左端と奥の人の頭の上端から、奥の人の右端と表の下端まで)を、viewBoxの中央に置く。
const LEFT = CARD.x;
const RIGHT = PEOPLE[2].x + PERSON_HALF_WIDTH;
const TOP = PEOPLE[2].y - PERSON_HEAD_RADIUS;
const BOTTOM = CARD.y + CARD.height;
const { x: TRANSLATE_X, y: TRANSLATE_Y } = centeringOffset(
  { left: LEFT, right: RIGHT, top: TOP, bottom: BOTTOM },
  K,
);

function Table() {
  const right = CARD.x + CARD.width;
  const bottom = CARD.y + CARD.height;
  return (
    <g>
      <rect
        {...CARD}
        rx={presetCardRadius(CARD.width)}
        fill="var(--background)"
      />
      <path
        d={`M${CARD.x} ${HEADER_BOTTOM}H${right}M${CARD.x} ${ROW_DIVIDER}H${right}M${LABEL_RIGHT} ${HEADER_BOTTOM}V${bottom}`}
      />
      <path
        d={`M${TITLE.x} ${TITLE.first}h${TITLE.width}M${TITLE.x} ${TITLE.second}h${TITLE.width * 0.6}`}
      />
    </g>
  );
}

export function TeamRecordFigure() {
  const area = { x: 0, y: 0, ...FIGURE_SIZE };
  return (
    <FigureSvg>
      <g
        transform={`translate(${TRANSLATE_X} ${TRANSLATE_Y}) scale(${K})`}
        strokeWidth={LINE}
      >
        <mask id="team-record-figure-mask" maskUnits="userSpaceOnUse" {...area}>
          <rect {...area} fill="white" stroke="none" />
          {/* 人の外形を、線の太さに両側の隙間14を足した太さで抜く */}
          <g
            stroke="black"
            fill="black"
            strokeWidth={(FIGURE_LINE + FIGURE_GAP * 2) / K}
          >
            {PEOPLE.map((person) => (
              <PersonMark key={person.x} x={person.x} y={person.y} />
            ))}
            {/* 人の間に枠の切れ端が残らないように、頭の上端から肩の下の角までの間もまとめて抜く */}
            <path
              d={`M${PEOPLE[0].x} ${TOP}H${PEOPLE[2].x}L${[...PEOPLE]
                .reverse()
                .map((person) => `${person.x} ${person.y + PERSON_SIDE_BOTTOM}`)
                .join("L")}Z`}
            />
          </g>
        </mask>
        <g mask="url(#team-record-figure-mask)">
          <Table />
        </g>
        {ARROW_ROWS.map((y) =>
          ARROW_COLUMNS.map((x, i) => (
            <ArrowMark key={`${x}-${y}`} x={x} y={y} color={PEOPLE[i].color} />
          )),
        )}
        {/* 上にいる奥の人から描く */}
        {[...PEOPLE]
          .sort((a, b) => a.y - b.y)
          .map((person) => (
            <PersonMark key={person.x} {...person} />
          ))}
      </g>
    </FigureSvg>
  );
}
