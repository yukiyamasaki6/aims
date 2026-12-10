import { afterEach, describe, expect, it, vi } from "vitest";
import { followRowKey, scrollPointerIntoView } from "./scroll-to-pointer";

// jsdomは寸法を測れないため、要素の矩形をスタブで与える。
// 領域は84〜516で、上下に16の余白を持つため、見えるべき範囲は100〜500になる。
function rectOf(top: number, bottom: number) {
  return { top, bottom } as DOMRect;
}

function mountRow(cell: { top: number; bottom: number }) {
  const container = document.createElement("main");
  container.setAttribute("data-follow-container", "");
  const card = document.createElement("div");
  card.setAttribute("data-distance-card", "");
  const row = document.createElement("div");
  row.setAttribute("data-follow-row", followRowKey("d-1", 1));
  card.append(row);
  container.append(card);
  document.body.append(container);
  vi.spyOn(container, "getBoundingClientRect").mockReturnValue(rectOf(84, 516));
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
    rectOf(cell.top, cell.bottom),
  );
  const scrollBy = vi.fn();
  container.scrollBy = scrollBy;
  return { scrollBy, container, card };
}

// 固定表示(下端が`bottom`)を、`parent`の中に置く。
function addSticky(parent: Element, bottom: number) {
  const sticky = document.createElement("div");
  sticky.setAttribute("data-sticky-inset", "");
  parent.prepend(sticky);
  vi.spyOn(sticky, "getBoundingClientRect").mockReturnValue(
    rectOf(bottom - 40, bottom),
  );
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("scrollPointerIntoView", () => {
  it.each([
    ["見える範囲に収まる", 200, 240],
    ["見える範囲の端にちょうど接する", 100, 500],
    ["下に1はみ出す(許容の範囲)", 461, 501],
    ["上に1はみ出す(許容の範囲)", 99, 139],
  ])("行が%s場合は動かさない", (_label, top, bottom) => {
    const { scrollBy } = mountRow({ top, bottom });
    scrollPointerIntoView(document, "d-1", 1, 0);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("行が下に2はみ出す場合は、はみ出した分だけ下へスクロールする", () => {
    const { scrollBy } = mountRow({ top: 462, bottom: 502 });
    scrollPointerIntoView(document, "d-1", 1, 0);
    expect(scrollBy).toHaveBeenCalledWith({ top: 2, behavior: "smooth" });
  });

  it("行が上に2はみ出す場合は、はみ出した分だけ上へスクロールする", () => {
    const { scrollBy } = mountRow({ top: 98, bottom: 138 });
    scrollPointerIntoView(document, "d-1", 1, 0);
    expect(scrollBy).toHaveBeenCalledWith({ top: -2, behavior: "smooth" });
  });

  it("行が上下の両方にはみ出す場合は、下に隠れる分を優先する", () => {
    const { scrollBy } = mountRow({ top: 90, bottom: 510 });
    scrollPointerIntoView(document, "d-1", 1, 0);
    expect(scrollBy).toHaveBeenCalledWith({ top: 10, behavior: "smooth" });
  });

  it("縦向きのテンキーの上端の線の分だけ、見える範囲の下端を上げる", () => {
    // 見える範囲の下端は498になり、500の行は2だけ隠れる(線が無ければ許容の範囲で動かさない)。
    const { scrollBy } = mountRow({ top: 460, bottom: 500 });
    scrollPointerIntoView(document, "d-1", 1, 2);
    expect(scrollBy).toHaveBeenCalledWith({ top: 2, behavior: "smooth" });
  });

  it("同じ距離と距離の外の固定表示の下に隠れる行は見せ、別の距離の固定表示は見ない", () => {
    const { scrollBy, container, card } = mountRow({ top: 150, bottom: 190 });
    const other = document.createElement("div");
    other.setAttribute("data-distance-card", "");
    container.append(other);
    addSticky(other, 300);
    addSticky(container, 140);
    addSticky(card, 160);

    scrollPointerIntoView(document, "d-1", 1, 0);

    expect(scrollBy).toHaveBeenCalledWith({ top: -10, behavior: "smooth" });
  });

  it("行が無ければ何もしない", () => {
    const { scrollBy } = mountRow({ top: 0, bottom: 10 });
    scrollPointerIntoView(document, "d-2", 1, 0);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
