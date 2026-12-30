// 後段のネットワーク(研究側の stage4 の net の順伝播)。足し合わせのスコアに、小さな補正を足して、矢の点数を選ぶ。

import type { Evidence } from "./reader-evidence";
import { CLASSES, N_ARROWS } from "./reader-relations";
import weights from "./reader-weights.json";

const FLOOR = -12;
const LAMBDA_MAX = 30;
const state = weights.state as unknown as Record<
  string,
  number[] | number[][] | number
>;

const softplus = (x: number) => (x > 20 ? x : Math.log1p(Math.exp(x)));
const lam = (state.raw_lam as number[]).map(softplus);
const beta = softplus(state.raw_beta as number);

// 重みは、行ごとにつなげた1つの配列にする。
// wTは入力ごとに並べ替えたもの(入力が0の項を省いて足すため)。
type Linear = {
  w: Float64Array;
  wT: Float64Array;
  b: Float64Array;
  inputs: number;
};
const layer = (name: string): Linear => {
  const rows = state[`${name}.weight`] as number[][];
  const outputs = rows.length;
  const wT = new Float64Array(outputs * rows[0].length);
  rows.forEach((row, o) => {
    row.forEach((v, i) => {
      wT[i * outputs + o] = v;
    });
  });
  return {
    w: Float64Array.from(rows.flat()),
    wT,
    b: Float64Array.from(state[`${name}.bias`] as number[]),
    inputs: rows[0].length,
  };
};
const message = [layer("message.0"), layer("message.2")];
const node = [layer("node.0"), layer("node.2"), layer("node.4")];
const WIDTH = message[1].b.length;

// 入力に0が多い(直前がReLU)ときの計算。0の項を省くだけで、足す順は同じなので結果は変わらない。
function applySparse(l: Linear, x: Float64Array, out: Float64Array) {
  const outputs = l.b.length;
  out.set(l.b);
  for (let i = 0; i < l.inputs; i++) {
    const v = x[i];
    if (v === 0) continue;
    const row = i * outputs;
    for (let o = 0; o < outputs; o++) out[o] += l.wT[row + o] * v;
  }
  for (let o = 0; o < outputs; o++) if (out[o] < 0) out[o] = 0;
}

function apply(l: Linear, x: Float64Array, out: Float64Array, relu: boolean) {
  const n = l.inputs;
  for (let o = 0, base = 0; o < l.b.length; o++, base += n) {
    let sum = l.b[o];
    for (let i = 0; i < n; i++) sum += l.w[base + i] * x[i];
    out[o] = relu && sum < 0 ? 0 : sum;
  }
}

// 矢のスコア(144×13)。
function arrowScores(ev: Evidence): Float64Array {
  const pairs = ev.arrows.length;
  const logP = Float64Array.from(ev.logProbs, (v) => Math.max(v, FLOOR));
  // 足し合わせ(standard)
  const standard = Float64Array.from(ev.logProbs);
  for (let i = 0; i < N_ARROWS * CLASSES; i++)
    standard[i] += beta * Math.log(ev.prior[i]);
  // 組(関係, その矢)ごとの特徴の、関係の番号。
  const relationOf = new Int32Array(pairs);
  let at = 0;
  ev.sizes.forEach((size, r) => {
    for (let j = 0; j < size; j++) relationOf[at++] = r;
  });
  for (let k = 0; k < pairs; k++) {
    const l = lam[ev.kinds[relationOf[k]]];
    const scale = Math.expm1(Math.min(l, LAMBDA_MAX));
    for (let c = 0; c < CLASSES; c++)
      standard[ev.arrows[k] * CLASSES + c] += Math.log1p(
        scale * ev.match[k * CLASSES + c],
      );
  }
  // メッセージ
  const summed = new Float64Array(N_ARROWS * CLASSES * WIDTH);
  const pairFeatures = new Float64Array(6);
  const hidden = new Float64Array(WIDTH);
  const out1 = new Float64Array(WIDTH);
  for (let k = 0; k < pairs; k++) {
    const r = relationOf[k];
    const arrow = ev.arrows[k];
    let top = 0;
    for (let c = 0; c < CLASSES; c++)
      top = Math.max(top, ev.match[k * CLASSES + c]);
    for (let c = 0; c < CLASSES; c++) {
      const m = ev.match[k * CLASSES + c];
      pairFeatures[0] = Math.log(m + 1e-4) / 4;
      pairFeatures[1] = m;
      pairFeatures[2] = m / (top + 1e-6);
      pairFeatures[3] = logP[arrow * CLASSES + c] / 4;
      pairFeatures[4] = ev.total[r];
      pairFeatures[5] = ev.cell[r];
      // 種類の1つ有効な入力は、その列の重みを足すだけにする。
      const kindColumn = 6 + ev.kinds[r];
      const first = message[0];
      for (let o = 0, base = 0; o < WIDTH; o++, base += first.inputs) {
        let sum = first.b[o] + first.w[base + kindColumn];
        for (let j = 0; j < 6; j++) sum += first.w[base + j] * pairFeatures[j];
        hidden[o] = sum < 0 ? 0 : sum;
      }
      applySparse(message[1], hidden, out1);
      const base = (arrow * CLASSES + c) * WIDTH;
      for (let w = 0; w < WIDTH; w++) summed[base + w] += out1[w];
    }
  }
  // 矢ごと・点数ごとの補正
  const scores = new Float64Array(N_ARROWS * CLASSES);
  const nodeFeatures = new Float64Array(WIDTH + 4 + CLASSES);
  const h1 = new Float64Array(WIDTH);
  const h2 = new Float64Array(WIDTH);
  const h3 = new Float64Array(1);
  for (let i = 0; i < N_ARROWS; i++) {
    let top = -Infinity;
    for (let c = 0; c < CLASSES; c++)
      top = Math.max(top, standard[i * CLASSES + c]);
    for (let c = 0; c < CLASSES; c++) {
      const idx = i * CLASSES + c;
      nodeFeatures[0] = logP[idx] / 4;
      nodeFeatures[1] = Math.exp(
        ev.logProbs[idx] < FLOOR * 100 ? -Infinity : ev.logProbs[idx],
      );
      nodeFeatures[2] = Math.max(standard[idx] - top, FLOOR) / 4;
      nodeFeatures[3] = Math.log(ev.share[idx]) / 4;
      for (let k = 0; k < CLASSES; k++) nodeFeatures[4 + k] = k === c ? 1 : 0;
      for (let w = 0; w < WIDTH; w++)
        nodeFeatures[4 + CLASSES + w] = summed[idx * WIDTH + w] / 8;
      apply(node[0], nodeFeatures, h1, true);
      apply(node[1], h1, h2, true);
      apply(node[2], h2, h3, false);
      scores[idx] = standard[idx] + h3[0];
    }
  }
  return scores;
}

// 矢ごとの最大のクラス(144)。
export function readArrows(ev: Evidence): Int32Array {
  const scores = arrowScores(ev);
  const out = new Int32Array(N_ARROWS);
  for (let i = 0; i < N_ARROWS; i++) {
    let best = 0;
    for (let c = 1; c < CLASSES; c++)
      if (scores[i * CLASSES + c] > scores[i * CLASSES + best]) best = c;
    out[i] = best;
  }
  return out;
}
