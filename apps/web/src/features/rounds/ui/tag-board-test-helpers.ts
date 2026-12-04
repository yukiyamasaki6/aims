import { vi } from "vitest";

// jsdomはレイアウトを計算しないため、射手を登録の画面の置き先とタグの矩形を、実際の並び(左に射手の4行、右に「共有中」の列)の形で与える。
// 呼び出し側は、テストの後に`vi.restoreAllMocks()`で戻す。

const ROW_HEIGHT = 40;
const TAG_HEIGHT = 32;
const AREA_HEIGHT = ROW_HEIGHT * 4;

export function boxOf(
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    // biome-ignore lint/style/useNamingConvention: DOMRectの標準のメソッド名
    toJSON: () => ({}),
  };
}

const slotBox = (number: number) =>
  boxOf(0, (number - 1) * ROW_HEIGHT, 100, ROW_HEIGHT);
const columnBox = () => boxOf(140, 0, 100, AREA_HEIGHT);

// 射手の行の中のタグは行の中に、「共有中」の列のタグは列の同じ順番の行の中に置く。
function tagBox(span: Element): DOMRect {
  const row = span.closest("[data-testid^='shooter-slot-']");
  if (row) {
    const number = Number(row.getAttribute("data-testid")?.split("-").at(-1));
    return boxOf(24, (number - 1) * ROW_HEIGHT + 4, 68, TAG_HEIGHT);
  }
  const item = span.closest("li");
  const index = [...(item?.parentElement?.children ?? [])].indexOf(
    item as Element,
  );
  return boxOf(156, index * ROW_HEIGHT + 4, 68, TAG_HEIGHT);
}

const isTagSpan = (element: Element) =>
  element.querySelector(":scope > [data-testid='owner-tag']") !== null;

// ドラッグ中に重ねて描くタグは、ダイアログの外にある。
const isOverlayTag = (element: Element) =>
  element.querySelector(":scope > [data-testid='tag-grip']") !== null &&
  element.closest("[data-testid='round-members-dialog']") === null;

// 射手の表の、行を収めるスクロールの領域。
const isSlotArea = (element: Element) =>
  element.matches("[data-scroll-area]") &&
  element.querySelector("[data-testid='shooter-slot-1']") !== null;

const isColumnFrame = (element: Element) =>
  element.querySelector(":scope > * > [data-testid='owner-column']") !== null;

function boardBox(element: Element): DOMRect {
  const testId = element.getAttribute("data-testid") ?? "";
  if (testId.startsWith("shooter-slot-")) {
    return slotBox(Number(testId.split("-").at(-1)));
  }
  if (isSlotArea(element)) return boxOf(0, 0, 100, AREA_HEIGHT);
  if (isColumnFrame(element)) return columnBox();
  if (isTagSpan(element)) return tagBox(element);
  // 重ねて描くタグは、つかんだ(フォーカスのある)タグと同じ矩形にする。
  const grabbed = document.activeElement?.parentElement;
  if (isOverlayTag(element) && grabbed) return tagBox(grabbed);
  return boxOf(0, 0, 0, 0);
}

export function stubTagBoardRects() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      return boardBox(this);
    },
  );
}
