import { describe, expect, it } from "vitest";
import { formatAverage } from "./format-average";

// 平均は合計÷入力済みの本数で求まるため、入力も同じ割り算で作る。
describe("formatAverage", () => {
  it("10未満の平均は、小数点以下2桁で示す(1未満と0を含む)", () => {
    // Given

    // When
    const texts = [9 / 1, 28 / 3, 2 / 3, 0 / 3].map(formatAverage);

    // Then
    expect(texts).toEqual(["9.00", "9.33", "0.67", "0.00"]);
  });

  it("小数第3位がちょうど5の平均は、切り上げる", () => {
    // Given

    // When
    // 3÷40=0.075と399÷40=9.975は、2進では5より僅かに小さい値になる。
    const texts = [3 / 40, 399 / 40, 1997 / 200].map(formatAverage);

    // Then
    expect(texts).toEqual(["0.08", "9.98", "9.99"]);
  });

  it("10の平均と、四捨五入して10になる平均は「10.0」と示し、10に届かない平均は小数点以下2桁のままにする", () => {
    // Given

    // When
    const texts = [10 / 1, 1999 / 200, 2159 / 216, 1998 / 200].map(
      formatAverage,
    );

    // Then
    expect(texts).toEqual(["10.0", "10.0", "10.0", "9.99"]);
  });

  it("平均が無いときは空にする", () => {
    // Given

    // When
    const text = formatAverage(null);

    // Then
    expect(text).toBe("");
  });
});
