// 平均点の表示。小数第3位を四捨五入して第2位まで示し、10になる値は「10.0」にする。値が無ければ空にする。
// `toFixed`は2進の値で丸め、ちょうど中間の値(3÷40など)を切り捨てることがあるため、百分の一の整数にしてから示す。足す値は2進の誤差を打ち消す分で、表示の結果を分ける差より小さい。
export function formatAverage(average: number | null): string {
  if (average === null) return "";
  const hundredths = Math.round(average * 100 + 1e-9);
  return (hundredths / 100).toFixed(hundredths >= 1000 ? 1 : 2);
}
