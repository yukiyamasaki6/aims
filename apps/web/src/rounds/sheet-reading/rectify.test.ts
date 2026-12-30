import { describe, expect, it } from "vitest";
import {
  estimateHomography,
  type Gray,
  rectifyToSquare,
  transformPoint,
} from "./rectify";

// 横線と縦線の格子を、傾き(度)と遠近で撮った写真。写真の画素ごとに、正位置の座標を逆に求めて描く。
function gridPhoto(size: number, tiltDegrees: number, perspective = 0): Gray {
  const data = new Uint8Array(size * size);
  const c = size / 2;
  const cos = Math.cos((tiltDegrees * Math.PI) / 180);
  const sin = Math.sin((tiltDegrees * Math.PI) / 180);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - c;
      const dy = y - c;
      const w = 1 + perspective * dx;
      // 写真の座標から、正位置の座標へ。
      const u = (cos * dx + sin * dy) / w + c;
      const v = (-sin * dx + cos * dy) / w + c;
      const onLine =
        Math.floor(u / 40) % 2 === 0 || Math.floor(v / 40) % 2 === 0;
      const border = Math.min(u, v, size - u, size - v) < 10;
      data[y * size + x] = onLine && !border ? 0 : 255;
    }
  }
  return { data, width: size, height: size };
}

// 点p0から1を足した方向の、補正後の向き(度)。
function directionAfter(
  homography: number[],
  from: [number, number],
  to: [number, number],
) {
  const [ax, ay] = transformPoint(homography, from);
  const [bx, by] = transformPoint(homography, to);
  return (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
}

describe("estimateHomography", () => {
  it("傾いた格子の横線を、水平に直す変換を返す", () => {
    // Given
    const photo = gridPhoto(480, 8);

    // When
    const homography = estimateHomography(photo);

    // Then
    // 写真の中で、正位置で水平な線の向きは、8度である。
    const c = 240;
    const rad = (8 * Math.PI) / 180;
    const angle = directionAfter(
      homography,
      [c, c],
      [c + Math.cos(rad) * 100, c + Math.sin(rad) * 100],
    );
    expect(Math.abs(angle)).toBeLessThan(1.5);
  });

  it("傾きのない写真は、ほぼそのままにする", () => {
    // Given
    const photo = gridPhoto(480, 0);

    // When
    const homography = estimateHomography(photo);

    // Then
    const angle = directionAfter(homography, [240, 240], [340, 240]);
    expect(Math.abs(angle)).toBeLessThan(1);
  });

  it("縁がほとんどない写真は、変換しない(単位行列)", () => {
    // Given
    const blank: Gray = {
      data: new Uint8Array(200 * 200).fill(128),
      width: 200,
      height: 200,
    };

    // When
    const homography = estimateHomography(blank);

    // Then
    expect(homography).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe("rectifyToSquare", () => {
  it("指定した一辺の正方形の画像を返し、写真の外は0にする", () => {
    // Given
    const photo = gridPhoto(300, 0);
    const wide: Gray = {
      data: new Uint8Array(300 * 150).fill(255),
      width: 300,
      height: 150,
    };

    // When
    const out = rectifyToSquare(wide, 64);

    // Then
    expect(out).toHaveLength(64 * 64);
    expect(out[0]).toBe(0);
    expect(out[32 * 64 + 32]).toBe(255);
    expect(photo.width).toBe(300);
  });
});
