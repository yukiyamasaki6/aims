import type {
  ClientRect,
  CollisionDetection,
  KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boxOf } from "./tag-board-test-helpers";
import { COLUMN_ID, slotCollision, slotCoordinates } from "./tag-drop-targets";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

// 射手の4行(左、高さ40)と、右の「共有中」の列。
const SLOT_RECTS = [1, 2, 3, 4].map(
  (n) => [n, boxOf(0, (n - 1) * 40, 100, 40)] as const,
);
const COLUMN_RECT = boxOf(140, 0, 100, 160);

// 射手の行は、`visibleHeight`の高さだけ見えるスクロールの領域に収める。
function board(visibleHeight = 160) {
  const area = document.createElement("div");
  area.setAttribute("data-scroll-area", "true");
  area.getBoundingClientRect = () => boxOf(0, 0, 100, visibleHeight);
  document.body.append(area);
  const scrollIntoView = vi.fn();
  const nodes = new Map<number | string, HTMLElement>(
    SLOT_RECTS.map(([id]) => {
      const row = document.createElement("div");
      row.scrollIntoView = () => scrollIntoView(id);
      area.append(row);
      return [id, row];
    }),
  );
  const column = document.createElement("div");
  document.body.append(column);
  nodes.set(COLUMN_ID, column);
  const rects = new Map<number | string, ClientRect>([
    ...SLOT_RECTS,
    [COLUMN_ID, COLUMN_RECT],
  ]);
  const containers = new Map(
    [...nodes].map(([id, node]) => [id, { id, node: { current: node } }]),
  );
  return { rects, containers, scrollIntoView };
}

describe("slotCollision", () => {
  // 動かすタグの矩形と、ポインターの位置で、選ぶ置き先のIDを返す。
  function collide(
    collisionRect: ClientRect,
    pointer: { x: number; y: number },
    visibleHeight?: number,
  ) {
    const { rects, containers } = board(visibleHeight);
    return slotCollision({
      collisionRect,
      pointerCoordinates: pointer,
      droppableRects: rects,
      droppableContainers: [...containers.values()],
    } as unknown as Parameters<CollisionDetection>[0]).map((c) => c.id);
  }

  it("動かすタグの中心がある置き先を、ポインターが外にあっても選ぶ", () => {
    // Given

    // When
    const ids = collide(boxOf(20, 44, 68, 32), { x: 300, y: 300 });

    // Then
    expect(ids).toEqual([2]);
  });

  it("タグが重なりポインターが置き先の中でも、タグの中心が外なら選ばない", () => {
    // Given

    // When
    const ids = collide(boxOf(80, 44, 68, 32), { x: 90, y: 60 });

    // Then
    expect(ids).toEqual([]);
  });

  it("中心が置き先の中でも、その置き先がスクロールの領域の見えない部分にあれば選ばない", () => {
    // Given

    // When
    const ids = collide(boxOf(20, 124, 68, 32), { x: 54, y: 140 }, 100);

    // Then
    expect(ids).toEqual([]);
  });
});

describe("slotCoordinates", () => {
  // 射手の行`n`の中のタグと、「共有中」の列の中のタグの矩形。
  const inSlot = (n: number) => boxOf(20, (n - 1) * 40 + 4, 60, 32);
  const inColumn = (y: number) => boxOf(160, y, 60, 32);

  function move(
    code: string,
    collisionRect: ClientRect,
    visibleHeight?: number,
  ) {
    const { rects, containers, scrollIntoView } = board(visibleHeight);
    const event = new KeyboardEvent("keydown", { code, cancelable: true });
    const next = slotCoordinates(event, {
      currentCoordinates: { x: collisionRect.left, y: collisionRect.top },
      context: {
        collisionRect,
        droppableRects: rects,
        droppableContainers: containers,
      },
    } as unknown as Parameters<KeyboardCoordinateGetter>[1]);
    return { next, scrollIntoView };
  }

  it.each([
    ["下の矢印キーで、射手の行から次の行へ", "ArrowDown", inSlot(2), 20, 84],
    ["上の矢印キーで、射手の行から前の行へ", "ArrowUp", inSlot(2), 20, 4],
    [
      "右の矢印キーで、射手の行から「共有中」の列へ",
      "ArrowRight",
      inSlot(2),
      160,
      44,
    ],
    [
      "左の矢印キーで、「共有中」の列から高さの最も近い行へ",
      "ArrowLeft",
      inColumn(90),
      20,
      84,
    ],
  ])("%s、タグの中心を移す", (_name, code, rect, x, y) => {
    // Given

    // When
    const { next } = move(code, rect);

    // Then
    expect(next).toEqual({ x, y });
  });

  it("移り先の射手の行が隠れていれば、見える位置までスクロールする", () => {
    // Given

    // When
    const { scrollIntoView } = move("ArrowDown", inSlot(2), 80);

    // Then
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith(3);
  });

  it.each([
    ["先頭の行で上の矢印キー", "ArrowUp", inSlot(1)],
    ["末尾の行で下の矢印キー", "ArrowDown", inSlot(4)],
    ["射手の行で左の矢印キー", "ArrowLeft", inSlot(2)],
    ["「共有中」の列で上の矢印キー", "ArrowUp", inColumn(84)],
    ["「共有中」の列で下の矢印キー", "ArrowDown", inColumn(44)],
    ["「共有中」の列で右の矢印キー", "ArrowRight", inColumn(44)],
    ["矢印キー以外のキー", "KeyA", inSlot(2)],
  ])("%sは、移動しない", (_name, code, rect) => {
    // Given

    // When
    const { next } = move(code, rect);

    // Then
    expect(next).toBeUndefined();
  });
});
