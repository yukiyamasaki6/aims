// 数の枠の確率の表。数の枠ごとに、4桁までの数字(クラス0〜9)と「終わり」(クラス10)の対数確率から、値x(0〜9999)と「なし」の対数確率を求める。
export const NONE = 10000;
const DIGITS = 4;
const END = 10;
const CLASSES = 11;

export type NumberTable = {
  // 値xの対数確率(x=NONEは「なし」)。
  lp(slot: number, x: number): number;
  // 欄の最も確からしい値(「なし」を含む)と、その対数確率。
  best: Int32Array;
  max: Float64Array;
  // 値0〜size-1(sizeはNONEに切る)の確率。
  probs(slot: number, size: number): Float64Array;
};

// digits: (枠, 4, 11)の対数確率。
export function createNumberTable(
  digits: ArrayLike<number>,
  slots: number,
): NumberTable {
  const d = (slot: number, pos: number, c: number) =>
    digits[(slot * DIGITS + pos) * CLASSES + c];
  function lp(slot: number, x: number): number {
    if (x === NONE) return d(slot, 0, END);
    const text = String(x);
    let sum = 0;
    for (let i = 0; i < text.length; i++)
      sum += d(slot, i, text.charCodeAt(i) - 48);
    return text.length < DIGITS ? sum + d(slot, text.length, END) : sum;
  }
  const best = new Int32Array(slots);
  const max = new Float64Array(slots);
  for (let slot = 0; slot < slots; slot++) {
    // 桁数ごとに、各桁の最大の数字を選ぶ(先頭が0の並びは数でない)。
    const winner: number[] = [];
    const top: number[] = [];
    for (let pos = 0; pos < DIGITS; pos++) {
      let w = 0;
      for (let c = 1; c < 10; c++) if (d(slot, pos, c) > d(slot, pos, w)) w = c;
      winner.push(w);
      let t = 1;
      for (let c = 2; c < 10; c++) if (d(slot, pos, c) > d(slot, pos, t)) t = c;
      top.push(t);
    }
    let bestValue = NONE;
    let bestLp = d(slot, 0, END);
    for (let length = 1; length <= DIGITS; length++) {
      let value = 0;
      let sum = 0;
      for (let pos = 0; pos < length; pos++) {
        const c = pos === 0 && length > 1 ? top[0] : winner[pos];
        sum += d(slot, pos, c);
        value = value * 10 + c;
      }
      if (length < DIGITS) sum += d(slot, length, END);
      if (sum > bestLp) {
        bestLp = sum;
        bestValue = value;
      }
    }
    best[slot] = bestValue;
    max[slot] = bestLp;
  }
  const cache = new Map<string, Float64Array>();
  return {
    lp,
    best,
    max,
    probs(slot, size) {
      const key = `${slot}:${size}`;
      let out = cache.get(key);
      if (!out) {
        out = new Float64Array(Math.min(size, NONE));
        for (let x = 0; x < out.length; x++) out[x] = Math.exp(lp(slot, x));
        cache.set(key, out);
      }
      return out;
    },
  };
}
