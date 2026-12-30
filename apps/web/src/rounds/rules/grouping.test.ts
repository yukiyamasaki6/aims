// 期待値は`rounds/analysis`の「グルーピング」の定義(G = 2√(2 ln 2) σ、50%楕円の長径と短径 2√(2 ln 2·λ))から求める。
import { describe, expect, it } from "vitest";
import { shotGrouping } from ".";

const SINGLE = [{ center_x: 0, center_y: 0 }];

const at = (x: number | null, y: number | null) => ({ x, y });

// 分散(固有値)から、その分の直径を求める。
const diameterOf = (variance: number) =>
  2 * Math.sqrt(2 * Math.log(2)) * Math.sqrt(variance);

// 横に±2、縦に±1の4点。分散は横が8/3、縦が2/3である。
const WIDE = [at(-2, 0), at(2, 0), at(0, 1), at(0, -1)];

// 原点の周りに反時計回りに回す。
function rotate(points: typeof WIDE, angle: number) {
  return points.map(({ x, y }) =>
    at(
      (x ?? 0) * Math.cos(angle) - (y ?? 0) * Math.sin(angle),
      (x ?? 0) * Math.sin(angle) + (y ?? 0) * Math.cos(angle),
    ),
  );
}

describe("shotGrouping", () => {
  it("群の中心は平均、中心ずれは的の中心からの距離で、丸い散りの長径と短径は集矢直径に等しい", () => {
    // Given
    const shots = [at(2, 4), at(4, 4), at(3, 5), at(3, 3)];

    // When
    const { center, offset, diameter, ellipse } = shotGrouping(shots, SINGLE);

    // Then
    expect(center).toEqual({ x: 3, y: 4 });
    expect(offset).toBeCloseTo(5);
    expect(diameter).toBeCloseTo(diameterOf(2 / 3));
    expect(ellipse?.major).toBeCloseTo(diameterOf(2 / 3));
    expect(ellipse?.minor).toBeCloseTo(diameterOf(2 / 3));
  });

  it.each([
    ["横長", 0],
    ["右上がりの斜め", Math.PI / 4],
    ["右下がりの斜め", -Math.PI / 4],
  ])(
    "%sの散りは、長径の向きと長径・短径を返し、集矢直径の2乗は長径と短径の2乗の平均になる",
    (_label, angle) => {
      // Given
      const shots = rotate(WIDE, angle);

      // When
      const { diameter, ellipse } = shotGrouping(shots, SINGLE);

      // Then
      expect(ellipse?.major).toBeCloseTo(diameterOf(8 / 3));
      expect(ellipse?.minor).toBeCloseTo(diameterOf(2 / 3));
      expect(ellipse?.angle).toBeCloseTo(angle);
      expect(diameter).toBeCloseTo(diameterOf(5 / 3));
    },
  );

  it.each([
    [0, false, false, false],
    [1, true, false, false],
    [2, true, true, false],
    [3, true, true, true],
  ])(
    "矢が%i本のとき、求められる値だけを返す",
    (count, hasCenter, hasDiameter, hasEllipse) => {
      // Given
      const shots = WIDE.slice(0, count);

      // When
      const result = shotGrouping(shots, SINGLE);

      // Then
      expect(result.points).toHaveLength(count);
      expect(result.center !== null).toBe(hasCenter);
      expect(result.offset !== null).toBe(hasCenter);
      expect(result.diameter !== null).toBe(hasDiameter);
      expect(result.ellipse !== null).toBe(hasEllipse);
    },
  );

  it("一直線の散りは、短径が0になる", () => {
    // Given
    const shots = [at(0, 0), at(1, 1), at(2, 2)];

    // When
    const { ellipse } = shotGrouping(shots, SINGLE);

    // Then
    expect(ellipse?.minor).toBeCloseTo(0);
    expect(ellipse?.major).toBeCloseTo(diameterOf(2));
  });

  it("着弾位置の無い矢は除く", () => {
    // Given
    const shots = [at(1, 1), at(null, null), at(3, 1)];

    // When
    const { points, center } = shotGrouping(shots, SINGLE);

    // Then
    expect(points).toHaveLength(2);
    expect(center).toEqual({ x: 2, y: 1 });
  });

  it("三つ目の的では、各矢を最も近いスポットの中心からの位置にして重ねる", () => {
    // Given
    const spots = [0, 20, 40].map((x) => ({ center_x: x, center_y: 0 }));
    const shots = [at(1, 1), at(21, 1), at(39, 1)];

    // When
    const { points } = shotGrouping(shots, spots);

    // Then
    expect(points).toEqual([
      { x: 1, y: 1 },
      { x: 1, y: 1 },
      { x: -1, y: 1 },
    ]);
  });
});
