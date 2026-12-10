// 点数の配色。テンキーのキーは的のリング色のまま、記録済みのマスはその色を薄くしたトーンで塗る。
import { type ScoringTargetFace, scoreKeysFor } from "../rules";

const DARK_TEXT = "#231F20";

function rgbOf(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

// 背景色の上で読める文字色。明るい背景には黒系、暗い背景には白。
export function contrastText(hex: string): string {
  const [r, g, b] = rgbOf(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? DARK_TEXT : "#FFFFFF";
}

// 色相(度)と彩度。無彩色は色相0・彩度0とする。
function hueAndSaturation(hex: string): [number, number] {
  const [rn, gn, bn] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const diff = max - min;
  if (diff === 0) return [0, 0];
  const l = (max + min) / 2;
  const s = l > 0.5 ? diff / (2 - max - min) : diff / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / diff) % 6;
  else if (max === gn) h = (bn - rn) / diff + 2;
  else h = (rn - gn) / diff + 4;
  h *= 60;
  return [h < 0 ? h + 360 : h, s];
}

// 色相・彩度・明度の色を、`#RRGGBB`(大文字)にする。
function hexOfHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(h / 60);
  const [r, g, b] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.min(sector, 5)];
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

// 的の実際のリング色から、同じ色相・彩度のまま明度だけを上げた薄いトーンを作る。固定の配色表を持たず、任意の的の配色に追従する。
// 背景は常に薄い色なので、文字色は固定の黒系にする。
export function paleTone(hex: string): { bg: string; fg: string } {
  const [h, s] = hueAndSaturation(hex);
  return { bg: hexOfHsl(h, s, 0.9), fg: DARK_TEXT };
}

// 記録済みのマスの点数のリング色を、テンキーと同じキー構成から引く。Mと的に無い点数は、キー構成の末尾(M)の色とする。
export function ringColorFor(
  targetFace: ScoringTargetFace | undefined,
  scoreStr: string,
): string {
  const keys = scoreKeysFor(targetFace);
  const key =
    keys.find((k) => k.scoreStr === scoreStr) ?? keys[keys.length - 1];
  return key.color;
}

// 平均点の表示。小数第3位を四捨五入して第2位まで示し、10以上になる値は小数第1位までにする。値が無ければ空にする。
// `toFixed`は2進の値で丸め、ちょうど中間の値(3÷40など)を切り捨てることがあるため、百分の一の整数にしてから示す。足す値は2進の誤差を打ち消す分で、表示の結果を分ける差より小さい。
export function formatAverage(average: number | null): string {
  if (average === null) return "";
  const hundredths = Math.round(average * 100 + 1e-9);
  return (hundredths / 100).toFixed(hundredths >= 1000 ? 1 : 2);
}
