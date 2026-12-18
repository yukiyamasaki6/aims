// 的入力の描画の範囲と、触れる領域の画面上の点と着弾位置(cm)の対応。拡大・移動の状態は画面の中だけで持つ。
// 画面の座標は触れる領域の左上が原点で、右と下が正(px)。着弾位置は上が正(cm)。
import type { TargetFaceLayout } from "../rules";
import type { ShotPosition } from "./shot-position";

// タッチのポインターを指の上へ離す画面上の距離(ずらし幅、px)。親指に隠れないよう、ポインター(直径42px)を指から十分に離す。的の描画は、触れる領域の上下の端から少なくともこの距離だけ離して置く。下の帯に指を置くと、ポインターが的の下側に来る。
export const TOUCH_OFFSET = 76;
// 最も外側の帯の外に置く余白の幅の、的の大きさに対する比。
const MARGIN_RATIO = 0.1;
// 最も大きく拡大したときに見せる範囲の半分の幅の、的の大きさに対する比(122cmの的で約4.6cm)。最も小さいときは全体(倍率1)が入る。
const MIN_VISIBLE_RATIO = 0.0375;
// 開いたときに見せる中心部の半径の、的の大きさ(`size`、的全体の直径)に対する比。
// 1つの的は、的の半径の8割で、10点的では3点の帯まで(黄・赤・青)、フィールド的では2点の帯までになる。
// 三つ目の的は、各スポット(40・60cmでは半径が的の大きさの1/4)の約8割で、3つの的のどれも見えるようにする。
// 帯の一部だけを持つ的(80cmの5点までの的など)も、帯ではなく的の大きさで決め、同じ大きさの的と同じ範囲を見せる。
const SINGLE_CENTER_RATIO = 0.4;
const TRIPLE_CENTER_RATIO = 0.2;

// 描画の範囲(的と余白)。的の中心を原点とした、横と縦の半分の幅(cm)。
// `maxZoom`は最も大きい拡大の倍率で、見せる範囲が的の大きさに対して一定になるよう、範囲から求める。
export type DrawingBounds = {
  halfWidth: number;
  halfHeight: number;
  maxZoom: number;
};

// 拡大の倍率と、移動の量(px)。
export type TargetView = { zoom: number; panX: number; panY: number };

const FULL_VIEW: TargetView = { zoom: 1, panX: 0, panY: 0 };

// 触れる領域の大きさと、上に重なるボタンの行の高さ(`top`)と、ずらし幅(`bottom`)(px)。
// 見える部分は、領域からボタンの行の高さを除いた部分である。ずらし幅の帯はボタンに隠れないので、見える部分に含める。
export type AreaLayout = {
  width: number;
  height: number;
  top: number;
  bottom: number;
};
type ScreenPoint = { x: number; y: number };

// 見える部分の中心。移動していなければ、的の中心(三つ目の的では3つの配置の中心)をここに置く。
function viewCenter(area: AreaLayout): ScreenPoint {
  return { x: area.width / 2, y: area.top + (area.height - area.top) / 2 };
}

// 開いたときの状態。全てのスポットの中心部(的の大きさの`SINGLE_CENTER_RATIO`倍、三つ目では`TRIPLE_CENTER_RATIO`倍を半径とする円)が見える部分に入る最も大きい倍率にし、それらの中心部の範囲の中心を見える部分の中心に置く。
// 各的の外側は、見せる部分の外へはみ出してよい。
// 領域が大きさを持たないときは、全体が入る大きさにする。
export function initialView(
  face: TargetFaceLayout,
  area: AreaLayout,
  bounds: DrawingBounds,
): TargetView {
  const fit = fitScale(area, bounds);
  if (fit <= 0) return FULL_VIEW;
  const radius =
    face.size *
    (face.target_face_spots.length === 1
      ? SINGLE_CENTER_RATIO
      : TRIPLE_CENTER_RATIO);
  const xs = face.target_face_spots.map((s) => s.center_x);
  const ys = face.target_face_spots.map((s) => s.center_y);
  const left = Math.min(...xs) - radius;
  const right = Math.max(...xs) + radius;
  const bottom = Math.min(...ys) - radius;
  const top = Math.max(...ys) + radius;
  const scale = Math.min(
    area.width / (right - left),
    (area.height - area.top) / (top - bottom),
  );
  const zoom = Math.min(bounds.maxZoom, Math.max(1, scale / fit));
  const at = fit * zoom;
  return {
    zoom,
    panX: -at * ((left + right) / 2),
    panY: at * ((top + bottom) / 2),
  };
}

// 全てのスポットと、その外側の余白を含む範囲。的の中心が領域の中心に来るよう、原点を中心にとる。
export function drawingBounds(face: TargetFaceLayout): DrawingBounds {
  const margin = face.size * MARGIN_RATIO;
  let halfWidth = 0;
  let halfHeight = 0;
  for (const spot of face.target_face_spots) {
    const radius = Math.max(...spot.target_face_rings.map((r) => r.radius));
    halfWidth = Math.max(halfWidth, Math.abs(spot.center_x) + radius);
    halfHeight = Math.max(halfHeight, Math.abs(spot.center_y) + radius);
  }
  const halfMin = Math.min(halfWidth, halfHeight) + margin;
  return {
    halfWidth: halfWidth + margin,
    halfHeight: halfHeight + margin,
    maxZoom: Math.max(1, halfMin / (face.size * MIN_VISIBLE_RATIO)),
  };
}

// 拡大しないときの1cmあたりの画面上の長さ。描画の範囲を、領域の幅と、見える部分の上下からずらし幅を除いた高さに収める。下の帯に指を置くと、ポインターが描画の下端に来る。
function fitScale(area: AreaLayout, bounds: DrawingBounds): number {
  return Math.max(
    0,
    Math.min(
      area.width / (bounds.halfWidth * 2),
      (area.height - area.top - area.bottom * 2) / (bounds.halfHeight * 2),
    ),
  );
}

// 今の状態での1cmあたりの画面上の長さ。
export function viewScale(
  area: AreaLayout,
  bounds: DrawingBounds,
  view: TargetView,
): number {
  return fitScale(area, bounds) * view.zoom;
}

// 着弾位置の画面上の点。
export function screenOf(
  area: AreaLayout,
  bounds: DrawingBounds,
  view: TargetView,
  position: ShotPosition,
): ScreenPoint {
  const scale = viewScale(area, bounds, view);
  const center = viewCenter(area);
  return {
    x: center.x + view.panX + scale * position.x,
    y: center.y + view.panY - scale * position.y,
  };
}

// 画面上の点が指す着弾位置。描画の範囲の外の点は、範囲の端に留める。領域が大きさを持たなければnull。
export function positionOf(
  area: AreaLayout,
  bounds: DrawingBounds,
  view: TargetView,
  point: ScreenPoint,
): ShotPosition | null {
  const scale = viewScale(area, bounds, view);
  if (scale <= 0) return null;
  const center = viewCenter(area);
  const x = (point.x - center.x - view.panX) / scale;
  const y = -(point.y - center.y - view.panY) / scale;
  return {
    x: Math.min(bounds.halfWidth, Math.max(-bounds.halfWidth, x)),
    y: Math.min(bounds.halfHeight, Math.max(-bounds.halfHeight, y)),
  };
}

// 倍率`zoom`にし、`from`の下にあった点を`to`の下へ動かした状態。倍率は1から最大の間に、移動は領域の中心が描画の範囲の上に留まる範囲に限る。
function anchoredView(
  area: AreaLayout,
  bounds: DrawingBounds,
  view: TargetView,
  from: ScreenPoint,
  to: ScreenPoint,
  zoom: number,
): TargetView {
  const nextZoom = Math.min(bounds.maxZoom, Math.max(1, zoom));
  const ratio = nextZoom / view.zoom;
  // 点の、領域の中心からの位置は倍率の比で伸び縮みする。
  const center = viewCenter(area);
  const panX = to.x - center.x - (from.x - center.x - view.panX) * ratio;
  const panY = to.y - center.y - (from.y - center.y - view.panY) * ratio;
  const scale = viewScale(area, bounds, { ...FULL_VIEW, zoom: nextZoom });
  const limitX = scale * bounds.halfWidth;
  const limitY = scale * bounds.halfHeight;
  return {
    zoom: nextZoom,
    panX: Math.min(limitX, Math.max(-limitX, panX)),
    panY: Math.min(limitY, Math.max(-limitY, panY)),
  };
}

// 二本指の操作の始まりの状態と、2本の指の画面上の点。
export type PinchStart = {
  view: TargetView;
  first: ScreenPoint;
  second: ScreenPoint;
};

function midpoint(a: ScreenPoint, b: ScreenPoint): ScreenPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// タッチ画面の二本指を動かした後の状態。2本の指の間の距離の比で拡大・縮小し、始まりの中点の下にあった点を、今の中点の下へ動かす。
export function pinchedView(
  area: AreaLayout,
  bounds: DrawingBounds,
  start: PinchStart,
  first: ScreenPoint,
  second: ScreenPoint,
): TargetView {
  const startDistance = Math.hypot(
    start.second.x - start.first.x,
    start.second.y - start.first.y,
  );
  const distance = Math.hypot(second.x - first.x, second.y - first.y);
  const zoom =
    startDistance > 0
      ? (start.view.zoom * distance) / startDistance
      : start.view.zoom;
  return anchoredView(
    area,
    bounds,
    start.view,
    midpoint(start.first, start.second),
    midpoint(first, second),
    zoom,
  );
}

// タッチパッドのピンチ(拡大の倍率`factor`)の後の状態。`center`の下の点を動かさない。
export function zoomedView(
  area: AreaLayout,
  bounds: DrawingBounds,
  view: TargetView,
  center: ScreenPoint,
  factor: number,
): TargetView {
  return anchoredView(area, bounds, view, center, center, view.zoom * factor);
}

// タッチパッドの二本指のスクロール(画面上の移動の量)の後の状態。
export function movedView(
  area: AreaLayout,
  bounds: DrawingBounds,
  view: TargetView,
  dx: number,
  dy: number,
): TargetView {
  const center = viewCenter(area);
  return anchoredView(
    area,
    bounds,
    view,
    center,
    { x: center.x + dx, y: center.y + dy },
    view.zoom,
  );
}
