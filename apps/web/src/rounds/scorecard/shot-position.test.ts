// 位置から点数を決める判断を直接確かめる。0.01cmの丸めと帯の境界ちょうどは、画面の操作(px)から正確に作れないため。
import { describe, expect, it } from "vitest";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { scoreAtPosition } from "./shot-position";

// 屋外122cmの的(中心X 3.05、10 6.1、9 12.2、…、1 61)。
const outdoor = () => seedTargetFace("A1").target_face_spots;
// 屋内60cmの縦の三つ目(中心(0,32)・(0,0)・(0,-32)、10 3、…、6 15)。
const vertical = () => seedTargetFace("A6").target_face_spots;

describe("scoreAtPosition", () => {
  it("座標を含む帯のうち最も内側の帯の点数になり、中心はXで、XとXの外の10の間の点は10になる", () => {
    // When
    const center = scoreAtPosition(outdoor(), { x: 0, y: 0 });
    const ten = scoreAtPosition(outdoor(), { x: 4, y: 0 });
    const nine = scoreAtPosition(outdoor(), { x: 0, y: -9 });

    // Then
    expect(center).toEqual({ scoreStr: "X", scoreInt: 10, x: 0, y: 0 });
    expect(ten).toMatchObject({ scoreStr: "10", scoreInt: 10 });
    expect(nine).toMatchObject({ scoreStr: "9", scoreInt: 9 });
  });

  it("帯の半径ちょうどの点はその帯に含め、0.01cm外の点は1つ外の帯になる", () => {
    // When
    // 浮動小数では3.66² + 4.88²が37.21、6.1²が37.209999999999994になり、そのまま比べると境界ちょうどを外す。
    const onBoundary = scoreAtPosition(outdoor(), { x: 3.66, y: 4.88 });
    const outside = scoreAtPosition(outdoor(), { x: 3.66, y: 4.89 });

    // Then
    expect(onBoundary).toMatchObject({ scoreStr: "10", scoreInt: 10 });
    expect(outside).toMatchObject({ scoreStr: "9", scoreInt: 9 });
  });

  it("座標を0.01cmに丸めてから点数を決め、丸めた座標を返す", () => {
    // When
    const result = scoreAtPosition(outdoor(), { x: 6.104, y: 0 });

    // Then
    expect(result).toEqual({ scoreStr: "10", scoreInt: 10, x: 6.1, y: 0 });
  });

  it("全ての帯の外の点はMになり、座標はそのまま返る", () => {
    // When
    const result = scoreAtPosition(outdoor(), { x: 70, y: -5.5 });

    // Then
    expect(result).toEqual({ scoreStr: "M", scoreInt: 0, x: 70, y: -5.5 });
  });

  it("三つ目では、中心でないスポットの中心はその中心の点、そのスポットの境界ちょうどはその帯の点、スポットの間はMになり、座標は的全体の座標のまま返る", () => {
    // When
    const center = scoreAtPosition(vertical(), { x: 0, y: 32 });
    const boundary = scoreAtPosition(vertical(), { x: 0, y: 47 });
    const between = scoreAtPosition(vertical(), { x: 0, y: 16.5 });

    // Then
    expect(center).toEqual({ scoreStr: "10", scoreInt: 10, x: 0, y: 32 });
    expect(boundary).toEqual({ scoreStr: "6", scoreInt: 6, x: 0, y: 47 });
    expect(between).toEqual({ scoreStr: "M", scoreInt: 0, x: 0, y: 16.5 });
  });
});
