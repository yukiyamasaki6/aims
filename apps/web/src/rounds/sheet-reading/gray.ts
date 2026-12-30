import type { Gray } from "./rectify";

// RGBAの画素を、輝度(0.299R+0.587G+0.114B)の濃淡の画像にする。
export function grayOfRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.round(
      0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2],
    );
  }
  return { data, width, height };
}

// 長辺がlongSideを超えるときだけ、縦横の比を保って縮めた大きさ。
export function fitSize(width: number, height: number, longSide: number) {
  const scale = Math.min(1, longSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
