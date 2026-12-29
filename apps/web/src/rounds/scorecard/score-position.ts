// 点数の横軸上の位置(列の番号。列の中央が整数)。隣り合う点数の列の間を、点数の差で按分する。
// `scores`は左の列からの点数(昇順)である。
export function scorePosition(
  scores: readonly number[],
  score: number,
): number {
  const right = scores.findIndex((s) => s >= score);
  if (right <= 0) return 0;
  const left = right - 1;
  return left + (score - scores[left]) / (scores[right] - scores[left]);
}
