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

// 的の実際のリング色から、同じ色相・彩度のまま明度だけを90%にした薄いトーン(CSSの相対の色の指定)。固定の配色表を持たず、任意の的の配色に追従する。
// 背景は常に薄い色なので、文字色は固定の黒系にする。
export function paleTone(hex: string): { bg: string; fg: string } {
  return { bg: `hsl(from ${hex} h s 90%)`, fg: DARK_TEXT };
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

// 平均点の表示。小数第3位を四捨五入して第2位まで示し、10以上になる値は小数第1位までにする。値が無い(分母が0)ときは記号「-」にする。
// `toFixed`は2進の値で丸め、ちょうど中間の値(3÷40など)を切り捨てることがあるため、百分の一の整数にしてから示す。足す値は2進の誤差を打ち消す分で、表示の結果を分ける差より小さい。
export function formatAverage(average: number | null): string {
  if (average === null) return "-";
  const hundredths = Math.round(average * 100 + 1e-9);
  return (hundredths / 100).toFixed(hundredths >= 1000 ? 1 : 2);
}
