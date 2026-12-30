import { describe, expect, it } from "vitest";
import { fitSize, grayOfRgba } from "./gray";

describe("grayOfRgba", () => {
  it("画素を、輝度(0.299R+0.587G+0.114B)の濃淡にする", () => {
    // Given
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255,
    ]);

    // When
    const gray = grayOfRgba(rgba, 2, 2);

    // Then
    expect([...gray.data]).toEqual([76, 150, 255, 0]);
    expect(gray).toMatchObject({ width: 2, height: 2 });
  });
});

describe("fitSize", () => {
  it("長辺が上限より長ければ、縦横の比を保って上限に縮める", () => {
    expect(fitSize(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
  });

  it("上限以下なら、そのままにする", () => {
    expect(fitSize(1200, 800, 2000)).toEqual({ width: 1200, height: 800 });
  });
});
