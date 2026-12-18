import { useTranslations } from "next-intl";
import type {
  TargetFaceLayout,
  TargetFaceRing,
  TargetFaceSpotLayout,
} from "../rules";

// 帯の境界線の太さ(cm)。競技規則(WA Book 2)の上限で、フィールド的(8.2.1.2)は1mm、それ以外の的(7.2.2.1)は2mm。実寸なので、図を大きく描くほど太く見える。
function lineWidthCm(format: string): number {
  return format === "field" ? 0.1 : 0.2;
}

// 規定（標的中心に太さ1mm・長さ4mm以下の「＋」を付け、中心位置を示す）に
// 基づく固定値。radius等と同じcm単位で、的のサイズに関わらず一定の実寸。
const CENTER_CROSS_ARM_LENGTH_CM = 0.2;
const CENTER_CROSS_STROKE_WIDTH_CM = 0.1;

// 的をリングデータ（半径・色・境界線色）から同心円として描画する。
// target_facesの名称文字列には依存しない。cm単位の半径をそのままviewBoxに
// 渡す。1つ目の的はspotsに1要素だけ渡せばよく、
// 3つ目（トライアングル/バーティカル）等の複数スポットもcenter_x/center_yの
// 相対位置で正しく配置して描画する。的選択UIのように、実際のレイアウトの違いを
// 一目で見分けたい場面で使う。center_yはデータ上「上が正」のため、SVGのy軸
// （下が正）に合わせて符号を反転させる。
export function TargetFaceIcon({
  spots,
  format,
  size,
}: {
  spots: TargetFaceSpotLayout[];
  // 的の種別。境界線の太さを決める。
  format: string;
  size: number;
}) {
  const viewExtent = spotsViewExtent(spots);

  return (
    <svg
      viewBox={`${-viewExtent} ${-viewExtent} ${viewExtent * 2} ${viewExtent * 2}`}
      width={size}
      height={size}
      className="shrink-0"
      aria-hidden="true"
    >
      <TargetFaceSpots spots={spots} format={format} />
    </svg>
  );
}

// 的の全てのスポットを、cm単位の座標(SVGのy軸に合わせて下が正)で描く。大きさと位置は、描く先のSVGが決める。
export function TargetFaceSpots({
  spots,
  format,
}: {
  spots: readonly TargetFaceSpotLayout[];
  // 的の種別。境界線の太さを決める。
  format: string;
}) {
  return spots.map((spot) => (
    <TargetFaceSpot
      key={`${spot.center_x}-${spot.center_y}`}
      spot={spot}
      lineWidth={lineWidthCm(format)}
    />
  ));
}

// 全スポットを収める半分の幅。
function spotsViewExtent(spots: TargetFaceSpotLayout[]): number {
  let extent = 0;
  for (const spot of spots) {
    const spotMaxRadius = Math.max(
      ...spot.target_face_rings.map((r) => r.radius),
    );
    extent = Math.max(
      extent,
      Math.abs(spot.center_x) + spotMaxRadius,
      Math.abs(spot.center_y) + spotMaxRadius,
    );
  }
  // 境界線はリングの半径の内側に描く(`RingCircle`)ので、半径の外に余白は要らない。
  return extent;
}

function TargetFaceSpot({
  spot,
  lineWidth,
}: {
  spot: TargetFaceSpotLayout;
  lineWidth: number;
}) {
  const sorted = [...spot.target_face_rings].sort(
    (a, b) => b.radius - a.radius,
  );
  return (
    <g transform={`translate(${spot.center_x} ${-spot.center_y})`}>
      {sorted.map((r) => (
        <RingCircle key={r.z_index} ring={r} strokeWidth={lineWidth} />
      ))}
      <CenterCross />
    </g>
  );
}

// 標的中心の「＋」。
function CenterCross() {
  return (
    <>
      <line
        x1={-CENTER_CROSS_ARM_LENGTH_CM}
        y1={0}
        x2={CENTER_CROSS_ARM_LENGTH_CM}
        y2={0}
        stroke="#231F20"
        strokeWidth={CENTER_CROSS_STROKE_WIDTH_CM}
      />
      <line
        x1={0}
        y1={-CENTER_CROSS_ARM_LENGTH_CM}
        x2={0}
        y2={CENTER_CROSS_ARM_LENGTH_CM}
        stroke="#231F20"
        strokeWidth={CENTER_CROSS_STROKE_WIDTH_CM}
      />
    </>
  );
}

// 中心から見て的の色が変わるまで連続する内側のリング（例: 標準はX,10,9の黄）を
// 取り出す。得点表記を重ねる対象を「色」という見た目の単位で機械的に決めることで、
// 弓種等によって得点帯の構成が変わってもハードコードなしに追従できる。
// ringsは半径の小さい順に並べて渡す。
function innerSameColorRings(rings: TargetFaceRing[]): TargetFaceRing[] {
  const innerColor = rings[0].color;
  const result: TargetFaceRing[] = [];
  for (const r of rings) {
    if (r.color !== innerColor) break;
    result.push(r);
  }
  return result;
}

// 全体の円の半径に対する、切り出す横長の帯の高さ（中心から片側）の比率。
// 描く領域（枠線の内側）の幅73pxに対し高さ26px（枠線を足した外側は75×28px）で、
// 表記16px＋拡大図28pxが全体の図48pxの中央に収まる高さにする。
const CENTER_DETAIL_BAND_RATIO = 0.187;
// 得点表記は中心から右方向にしか置かれないため、左側は中心の印が欠けない
// 最小限（半径に対するこの比率）だけ残し、大部分を右側（表記がある側）に使う。
const CENTER_DETAIL_LEFT_MARGIN_RATIO = 0.05;

// 的中心部（同色の内側リング）を、扇形に切り出すのではなく円のまま横長の帯で
// クロップした拡大図。円自体は変形せず、単純に上下を狭く切り取るだけなので、
// 「写真の横長トリミング」と同じ自然な見え方になり、扇形特有の「なぜこの形か」
// という解釈の手間が生まれない。的サムネイル・サイズ表記と並べる独立した
// 要素として使う。
// 次の得点帯（色が変わる最初のリング）をどれだけ覗かせるかの比率
// （次のリングまでの距離に対する割合）。これが的の中心部だけを切り取った
// ものだと伝わるよう、少しだけ次の色を見せる。
const NEXT_RING_PEEK_RATIO = 0.15;

function TargetFaceCenterDetail({
  rings,
  lineWidth,
}: {
  rings: TargetFaceRing[];
  lineWidth: number;
}) {
  const sorted = [...rings].sort((a, b) => a.radius - b.radius);
  const cluster = innerSameColorRings(sorted);

  const clusterOuterRadius = cluster[cluster.length - 1].radius;
  const nextRing = sorted[cluster.length];
  const g = centerDetailGeometry(clusterOuterRadius, nextRing);

  return (
    <svg
      viewBox={`${g.leftEdge} ${-g.bandHalfHeight} ${g.cropWidth} ${g.bandHalfHeight * 2}`}
      width={CENTER_DETAIL_WIDTH}
      height={g.pixelHeight}
      className="box-content shrink-0 rounded-md border overflow-hidden"
      aria-hidden="true"
    >
      {nextRing && <RingCircle ring={nextRing} strokeWidth={lineWidth} />}
      {[...cluster].reverse().map((r) => (
        <RingCircle key={r.z_index} ring={r} strokeWidth={lineWidth} />
      ))}
      {cluster.map((r, i) => {
        const innerEdge = i === 0 ? 0 : cluster[i - 1].radius;
        const mid = (innerEdge + r.radius) / 2;
        return (
          <text
            key={r.z_index}
            x={mid}
            y={0}
            dy="-0.06em"
            fontSize={g.fontSize}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#231F20"
          >
            {r.score_str}
          </text>
        );
      })}
      <CenterCross />
    </svg>
  );
}

// 中心拡大図の切り出しの寸法（viewBoxと同じcm単位。pixelHeightだけpx）。
function centerDetailGeometry(
  clusterOuterRadius: number,
  nextRing: TargetFaceRing | undefined,
) {
  const cropRadius = nextRing
    ? clusterOuterRadius +
      (nextRing.radius - clusterOuterRadius) * NEXT_RING_PEEK_RATIO
    : clusterOuterRadius;

  const viewExtent = cropRadius;
  const bandHalfHeight = viewExtent * CENTER_DETAIL_BAND_RATIO;
  const leftEdge = -viewExtent * CENTER_DETAIL_LEFT_MARGIN_RATIO;
  const cropWidth = viewExtent - leftEdge;
  const pixelHeight = CENTER_DETAIL_WIDTH * ((bandHalfHeight * 2) / cropWidth);
  // フォントサイズはpx単位ではなくviewBoxと同じcm単位のスケールで指定する
  // 必要がある（そうしないと極端に巨大な文字になる）。
  const fontSize = clusterOuterRadius / 6;
  return {
    bandHalfHeight,
    leftEdge,
    cropWidth,
    pixelHeight,
    fontSize,
  };
}

// 境界線の外縁を、リングの半径から内側へ離す幅(cm)。的入力は着弾位置を0.01cmの単位に丸めてから点数を決め、丸めで点は最大で約0.0071cm(0.005cmの√2倍)外へ動く。線の外縁を0.01cm内側に置き、線の上のどの点も丸めた後に半径の内側に残るようにする。
const LINE_INSET_CM = 0.01;

// 得点帯の円。境界線は、競技規則どおり高い方の帯(この円)の内側に描く(線に触れた矢は高い方の点数になる)。
// strokeはパスを中心に太さの半分ずつ内外に描かれるため、線のある円はパスの半径を、太さの半分と`LINE_INSET_CM`だけ小さくする。線の外の`LINE_INSET_CM`の幅は外の帯の色に見えるが、点数はこの帯になる(画面では、的入力の最も大きい拡大でも2px未満)。
function RingCircle({
  ring,
  strokeWidth,
}: {
  ring: TargetFaceRing;
  strokeWidth: number;
}) {
  return (
    <circle
      r={
        ring.line_color
          ? ring.radius - strokeWidth / 2 - LINE_INSET_CM
          : ring.radius
      }
      fill={ring.color}
      stroke={ring.line_color ?? "none"}
      strokeWidth={strokeWidth}
    />
  );
}

// 的の情報表示（全体像・サイズ・中心拡大）。距離ごとの情報行（プリセット選択・
// ラウンド詳細の距離一覧・的選択リスト）で共通して使う。左に全体像、右に
// 上からサイズ表記・中心拡大を縦に並べる。右の列の幅はサイズ表記の桁数によらず
// 中心拡大の幅で決まるため、TargetFaceInfo全体の幅が常に一定になり、複数行に
// 並べたときも画像の位置が自動的に揃う（呼び出し側で列を分解する必要がない）。
// 幅375pxの画面でも距離の行が横にあふれないよう、寸法は箇所によらず固定する。
const THUMBNAIL_SIZE = 48;
// 拡大図の描く領域（枠線の内側）の幅。box-contentのため枠線2pxを足した外側は75px。
const CENTER_DETAIL_WIDTH = 73;

export function TargetFaceInfo({
  face,
}: {
  face: (TargetFaceLayout & { format: string }) | "missing";
}) {
  const t = useTranslations("rounds");
  if (face === "missing") {
    return <span className="min-w-0">{t("targetFaceMissing")}</span>;
  }

  return (
    <span className="flex items-center justify-center gap-1">
      <TargetFaceIcon
        spots={face.target_face_spots}
        format={face.format}
        size={THUMBNAIL_SIZE}
      />
      <span className="flex flex-col items-start">
        <span className="text-sm leading-4">
          {t("targetFaceSize", { size: String(face.size) })}
        </span>
        <TargetFaceCenterDetail
          rings={face.target_face_spots[0].target_face_rings}
          lineWidth={lineWidthCm(face.format)}
        />
      </span>
    </span>
  );
}
