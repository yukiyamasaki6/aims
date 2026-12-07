import {
  type ClientRect,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
  pointerWithin,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SCROLL_AREA_SELECTOR } from "./tag-board-styles";

// 「共有中」の列の置き先のID。射手の行の置き先のIDは番号である。
export const COLUMN_ID = "column";

const center = (rect: ClientRect) => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2,
});

const contains = (rect: ClientRect, { x, y }: { x: number; y: number }) =>
  x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

// 置き先を収めるスクロールの領域の、画面に見えている範囲。
const areaOf = (node: HTMLElement | null) =>
  node?.closest(SCROLL_AREA_SELECTOR)?.getBoundingClientRect();

// 置き先の判定。動かすタグの中心がある置き先を選び、どの置き先の上にも無ければ選ばない。利用者がドラッグで捉える位置は、つかんだ場所でなく動かすものの中心のため。
// スクロールして隠れた部分は、置き先にしない。
export const slotCollision: CollisionDetection = (args) => {
  const point = center(args.collisionRect);
  return pointerWithin({
    ...args,
    droppableContainers: args.droppableContainers.filter(({ node }) => {
      const area = areaOf(node.current);
      return !area || contains(area, point);
    }),
    pointerCoordinates: point,
  });
};

// 重なる範囲。
const intersection = (a: ClientRect, b: ClientRect): ClientRect => {
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  return {
    top,
    bottom,
    left,
    right,
    width: right - left,
    height: bottom - top,
  };
};

type Point = { x: number; y: number };

type Slot = { rect: ClientRect; node: HTMLElement | null };

// 射手の行の中央。隠れていれば、見える位置までスクロールしてから求める(`rect`はスクロールに追従する)。
function slotCenter(slot: Slot | undefined) {
  if (!slot) return;
  slot.node?.scrollIntoView?.({ block: "nearest" });
  return center(slot.rect);
}

// 上下の矢印キーの移動先の中心。進む向きにある射手の行のうち、最も近いものの中央。「共有中」の列からは上下へ移らない。
function verticalTarget(
  from: Point,
  slots: Slot[],
  column: ClientRect,
  step: 1 | -1,
) {
  if (contains(column, from)) return;
  const [target] = slots
    .filter(({ rect }) => !contains(rect, from))
    .filter(({ rect }) => (center(rect).y - from.y) * step > 0)
    .sort((a, b) => (center(a.rect).y - center(b.rect).y) * step);
  return slotCenter(target);
}

// 「共有中」の列の中の移動先の中心。左右の中央で、高さは今の位置を見えている範囲に収める。
function columnTarget(from: Point, area: ClientRect, height: number) {
  if (contains(area, from)) return;
  const y = Math.min(
    Math.max(from.y, area.top + height / 2),
    area.bottom - height / 2,
  );
  return { x: center(area).x, y };
}

// 左の矢印キーの移動先の中心。「共有中」の列からだけ、高さが最も近い射手の行の中央へ移る。
function slotTarget(from: Point, slots: Slot[], column: ClientRect) {
  if (!contains(column, from)) return;
  const distance = ({ rect }: Slot) => Math.abs(center(rect).y - from.y);
  const [target] = [...slots].sort((a, b) => distance(a) - distance(b));
  return slotCenter(target);
}

// 置き先の、見えている範囲。
function visibleRect(
  rect: ClientRect | undefined,
  node: HTMLElement | null | undefined,
) {
  const area = areaOf(node ?? null);
  return rect && area ? intersection(rect, area) : rect;
}

// キーボードでのドラッグの移動先。上下の矢印キーで隣の射手の行へ、右の矢印キーで「共有中」の列へ、左の矢印キーで「共有中」の列から射手の行へ移す。
export const slotCoordinates: KeyboardCoordinateGetter = (
  event,
  {
    context: { collisionRect, droppableRects, droppableContainers },
    currentCoordinates,
  },
) => {
  if (!event.code.startsWith("Arrow")) return;
  event.preventDefault();
  const nodeOf = (id: UniqueIdentifier) =>
    droppableContainers.get(id)?.node.current;
  const column = visibleRect(droppableRects.get(COLUMN_ID), nodeOf(COLUMN_ID));
  if (!collisionRect || !column) return;
  const slots = [...droppableRects.entries()]
    .filter(([id]) => id !== COLUMN_ID)
    .map(([id, rect]) => ({ rect, node: nodeOf(id) ?? null }));
  const from = center(collisionRect);
  const targets: Partial<Record<string, () => Point | undefined>> = {
    ArrowUp: () => verticalTarget(from, slots, column, -1),
    ArrowDown: () => verticalTarget(from, slots, column, 1),
    ArrowRight: () => columnTarget(from, column, collisionRect.height),
    ArrowLeft: () => slotTarget(from, slots, column),
  };
  const target = targets[event.code]?.();
  if (!target) return;
  return {
    x: Math.round(currentCoordinates.x + target.x - from.x),
    y: Math.round(currentCoordinates.y + target.y - from.y),
  };
};
