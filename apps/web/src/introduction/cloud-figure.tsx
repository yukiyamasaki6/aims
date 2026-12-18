import type { ReactNode } from "react";
import { ArrowheadMarker } from "./arrowhead-marker";
import {
  centeringOffset,
  FIGURE_GAP,
  FIGURE_LINE,
  FigureSvg,
} from "./figure-svg";
import {
  PHONE_HEIGHT,
  PHONE_SCREEN_CENTER,
  PHONE_WIDTH,
  PhoneFrame,
} from "./phone-frame";
import { StandardTarget } from "./standard-target";

// cloud の項目の図。左のスマホと右のノートPCを、上のクラウド(中は空)の中を通る1本の両向きの矢印でつなぐ。
// 構成: Phone・CloudOutline・Laptop・矢印1本。まとまりごとに、元の形の座標(自然な座標)のまま Group で拡大する。矢印の両端は定数で、スマホとノートPCは矢印の端から導く。
// 配置: クラウドを上の中央、スマホを左下、ノートPCを右下に置く。
// 絵は設計の座標(クラウドの左上を原点)で描き、全体を拡大率Kで拡大して、viewBoxの中央に置く。線の太さは、拡大率の逆数で補正して、図の座標で12にする。
const K = 1.295;
// 矢印の端と、周りの要素との隙間は、図の座標で14。端から周りの要素の線の中心までは、隙間に線の太さを足した距離にする。
const REACH = (FIGURE_GAP + FIGURE_LINE) / K;

// クラウドの輪郭(半径の違う円弧4つ)。自然な座標の外接の上端は201.8。
const CLOUD_PATH =
  "M642 478H917A64 64 0 0 0 950 358.2A74 74 0 0 0 858 284A110 110 0 0 0 642 302A88 88 0 0 0 642 478Z";
// 雲の輪郭は、拡大率 OUTLINE_SCALE で、位置 OUTLINE_ORIGIN に描く(設計の座標)。輪郭の上端の高さ CLOUD_OUTLINE_TOP は、この位置と拡大率から決まる(図全体の範囲の上端)。
const OUTLINE_SCALE = 1.26;
const OUTLINE_ORIGIN = { x: -775.206, y: -285.268 };
const CLOUD_OUTLINE_TOP = OUTLINE_ORIGIN.y + 201.8 * OUTLINE_SCALE;

// 矢印の軸は、スマホの真上の始点 ARROW_START から垂直に上がり、雲の中を通って、ノートPCの真上の終点 ARROW_END へ垂直に降りる3次ベジエ曲線。
// 2つの制御点は、端の真上の高さ ARROW_CONTROL_Y にあり、曲線のいちばん高い所が雲の中にくる。矢印は雲の上に描き、雲の中でも見える。雲の輪郭は、矢印と交わる所を切り欠く。矢じりは両端に付け、同期が双方向であることを示す。
const ARROW_START = { x: -150.785, y: 344.189 };
const ARROW_END = { x: 536.941, y: 362.058 };
const ARROW_CONTROL_Y = 110;
const PHONE_SCALE = 1.3;
const LAPTOP_SCALE = 1.4;

// スマホ(自然な座標は、PhoneFrame の基準。左上が原点)。上の辺の中心が、矢印の始点の真下(隙間14)にくる。
const PHONE = {
  left: ARROW_START.x - (PHONE_WIDTH * PHONE_SCALE) / 2,
  top: ARROW_START.y + REACH,
};
// ノートPC(自然な座標の、画面の上の辺の中心は x=1153、上の辺の線の中心は y=625、土台の半幅は 167)。上の辺の中心が、矢印の終点の真下(隙間14)にくる。
const LAPTOP = { centerX: 1153, top: 625, halfWidth: 167 };
const LAPTOP_ORIGIN = {
  x: ARROW_END.x - LAPTOP.centerX * LAPTOP_SCALE,
  y: ARROW_END.y + REACH - LAPTOP.top * LAPTOP_SCALE,
};

// 図全体の範囲(設計の座標)を、viewBoxの中央に置く。左端はスマホ、上端は雲の輪郭、右端はノートPC、下端はスマホで決まる。
const HALF_LINE = FIGURE_LINE / 2 / K;
const { x: TRANSLATE_X, y: TRANSLATE_Y } = centeringOffset(
  {
    left: PHONE.left - HALF_LINE,
    right:
      LAPTOP_ORIGIN.x +
      (LAPTOP.centerX + LAPTOP.halfWidth) * LAPTOP_SCALE +
      HALF_LINE,
    top: CLOUD_OUTLINE_TOP - HALF_LINE,
    bottom: PHONE.top + PHONE_HEIGHT * PHONE_SCALE + HALF_LINE,
  },
  K,
);

const ARROW_PATH = `M${ARROW_START.x} ${ARROW_START.y}C${ARROW_START.x} ${ARROW_CONTROL_Y} ${ARROW_END.x} ${ARROW_CONTROL_Y} ${ARROW_END.x} ${ARROW_END.y}`;

// 拡大率scaleの、自然な座標のまとまり。線の太さは、拡大率の逆数で補正する。
function Group({
  x,
  y,
  scale,
  children,
}: {
  x: number;
  y: number;
  scale: number;
  children: ReactNode;
}) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(${scale})`}
      strokeWidth={FIGURE_LINE / (K * scale)}
    >
      {children}
    </g>
  );
}

function Phone() {
  return (
    <Group x={PHONE.left} y={PHONE.top} scale={PHONE_SCALE}>
      <PhoneFrame x={0} y={0}>
        <StandardTarget
          x={PHONE_SCREEN_CENTER.x}
          y={PHONE_SCREEN_CENTER.y}
          outer={43.5}
          k={1 / (K * PHONE_SCALE)}
        />
      </PhoneFrame>
    </Group>
  );
}

// 雲の輪郭。内側は背景色で塗り、線は矢印(軸と両端の矢じり)の周りを隙間14で切り欠く。
function CloudOutline() {
  const outline = { ...OUTLINE_ORIGIN, scale: OUTLINE_SCALE };
  // 切り欠きの太さ。矢印の線の太さに、両側の隙間を足す。
  const cut = (FIGURE_LINE + FIGURE_GAP * 2) / K;
  const area = { x: -200, y: -200, width: 1000, height: 800 };
  return (
    <>
      <mask id="cloud-figure-outline-mask" maskUnits="userSpaceOnUse" {...area}>
        <rect {...area} fill="white" stroke="none" />
        <g stroke="black" fill="black">
          <ArrowheadMarker id="cloud-figure-cut-head" k={K} width={cut} />
          <path
            d={ARROW_PATH}
            fill="none"
            strokeWidth={cut}
            markerStart="url(#cloud-figure-cut-head)"
            markerEnd="url(#cloud-figure-cut-head)"
          />
        </g>
      </mask>
      <Group {...outline}>
        <path d={CLOUD_PATH} fill="var(--background)" stroke="none" />
      </Group>
      <g mask="url(#cloud-figure-outline-mask)">
        <Group {...outline}>
          <path d={CLOUD_PATH} />
        </Group>
      </g>
    </>
  );
}

function Laptop() {
  return (
    <Group x={LAPTOP_ORIGIN.x} y={LAPTOP_ORIGIN.y} scale={LAPTOP_SCALE}>
      <path d="M1002 805V645A20 20 0 0 1 1022 625H1284A20 20 0 0 1 1304 645V805" />
      <path d="M1024 805V654Q1024 649 1029 649H1277Q1282 649 1282 654V805" />
      <rect
        x="1030"
        y="655"
        width="246"
        height="144"
        fill="var(--background)"
        stroke="none"
      />
      <StandardTarget
        x={1103.5}
        y={725.5}
        outer={56}
        k={1 / (K * LAPTOP_SCALE)}
      />
      <path d="M1174 697H1253M1174 722H1253M1174 747H1235" />
      <rect
        x="986"
        y="805"
        width="334"
        height="42"
        rx="21"
        fill="var(--background)"
      />
      <path d="M1111 805C1113 822 1116 826 1126 826H1180C1190 826 1193 822 1195 805" />
    </Group>
  );
}

export function CloudFigure() {
  return (
    <FigureSvg>
      <defs>
        <ArrowheadMarker id="cloud-figure-arrowhead" k={K} />
      </defs>
      <g
        transform={`translate(${TRANSLATE_X} ${TRANSLATE_Y}) scale(${K})`}
        strokeWidth={FIGURE_LINE / K}
      >
        <Phone />
        <CloudOutline />
        <Laptop />
        <path
          d={ARROW_PATH}
          markerStart="url(#cloud-figure-arrowhead)"
          markerEnd="url(#cloud-figure-arrowhead)"
        />
      </g>
    </FigureSvg>
  );
}
