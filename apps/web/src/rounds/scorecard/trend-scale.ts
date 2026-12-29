// 得点推移のグラフの置き方(純粋)。値の列は横軸の順で、点の無いエンドはnullである。

// 縦軸の範囲。表示する値の範囲を中央に置き、幅は`minSpan`を下限にする。値が無ければnull。
export function trendRange(
  values: readonly (number | null)[],
  minSpan: number,
): { low: number; high: number } | null {
  const present = values.filter((v) => v !== null);
  if (present.length === 0) return null;
  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = Math.max(max - min, minSpan);
  const center = (min + max) / 2;
  return { low: center - span / 2, high: center + span / 2 };
}

// 値を点の下に置くか。線と重ならないように、線でつながる前後の点がどちらも(端では片方が)より高いときに下に置く。
export function isValueBelow(
  values: readonly (number | null)[],
  index: number,
): boolean {
  const value = values[index];
  if (typeof value !== "number") return false;
  const neighbors = [values[index - 1], values[index + 1]].filter(
    (v) => typeof v === "number",
  );
  return neighbors.length > 0 && neighbors.every((v) => v > value);
}
