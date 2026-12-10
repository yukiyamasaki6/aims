// 指しているマスの行を、テンキーと固定表示に隠れない位置まで見せる。要素は、呼ぶ側(フック)が渡す文書から探す。
const MARGIN = 16;
// サブピクセルの誤差で、固定表示やテンキーに接する見えている行を動かさないための許容。
const TOLERANCE = 1;

// 見えるべき範囲(固定表示の下端から領域の下端まで)に行を収めるスクロール量。下に隠れる場合を優先し、許容の範囲で接している行は動かさない。
function revealDelta(
  cell: { top: number; bottom: number },
  visible: { top: number; bottom: number },
): number {
  if (cell.bottom > visible.bottom + TOLERANCE) {
    return cell.bottom - visible.bottom;
  }
  if (cell.top < visible.top - TOLERANCE) return cell.top - visible.top;
  return 0;
}

// 追従の対象の行を指す属性(`data-follow-row`)の値。スクロールの領域は`data-follow-container`、距離のカードは`data-distance-card`で探す。
export function followRowKey(distanceId: string, endNumber: number): string {
  return `${distanceId}:${endNumber}`;
}

// 領域の中の固定表示(`data-sticky-inset`)の下端のうち最も下のもの。別の距離の小計は、対象の行を隠さないため除く。
function stickyBottom(
  container: Element,
  row: Element,
  fallback: number,
): number {
  const ownDistance = row.closest("[data-distance-card]");
  let bottom = fallback;
  for (const el of container.querySelectorAll("[data-sticky-inset]")) {
    const distance = el.closest("[data-distance-card]");
    if (distance !== null && distance !== ownDistance) continue;
    bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
  }
  return bottom;
}

// 指している行を、スクロールの領域(ヘッダーの下から、完了の帯・テンキーの上端まで)の中に見せる。見えていれば動かさない。
// `bottomOverlay`は、領域の下端に重なる縦向きのテンキーの上端の線の太さ(横向きは0)。
export function scrollPointerIntoView(
  root: ParentNode,
  distanceId: string,
  endNumber: number,
  bottomOverlay: number,
): void {
  const row = root.querySelector(
    `[data-follow-row="${followRowKey(distanceId, endNumber)}"]`,
  );
  const container = row?.closest<HTMLElement>("[data-follow-container]");
  if (!row || !container) return;
  const rowRect = row.getBoundingClientRect();
  const area = container.getBoundingClientRect();
  const delta = revealDelta(rowRect, {
    top: Math.max(area.top + MARGIN, stickyBottom(container, row, area.top)),
    bottom: area.bottom - bottomOverlay - MARGIN,
  });
  if (delta !== 0) container.scrollBy({ top: delta, behavior: "smooth" });
}
