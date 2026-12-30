// 属性の推定(研究側の stage5 の attributes の移植)。種別、弓種、区画(フィールドは行)ごとの距離と的を、字の割合、合計欄、点数分布から一度の計算で求める。学ぶ値はない。
// P(f, b, G, {d_u, a_u} | 画像) ∝ P(f) P(b) P(G) exp T(f) Π_u [ P(d_u, a_u | f, b) D_u(d_u) Π_{i∈u} m_i(a_u, d_u, G) ]

import { createNumberTable, NONE } from "./number-table";
import data from "./reader-attributes.json";
import {
  arrowIndex,
  BLANK,
  BLOCKS,
  CLASSES,
  FRAME_ROWS,
  LABELS,
  N_ARROWS,
  ROW_ARROWS,
} from "./reader-relations";

export type Format = "outdoor" | "indoor" | "field";
type Bow = "recurve" | "compound" | "barebow";

const DISTANCES = 100;
const LEVELS = 41;
const FLOOR = 1e-12;
const PRIOR_FLOOR = 1e-4;
const LEVEL_MEDIAN = 45;
const LEVEL_LOG_SD = 0.5;
const WRITTEN = CLASSES - 1;
const GROUP = 6;
const ACTIVE_MIN = 1e-5;
const FORMATS = data.formats as Format[];
const BOWS = data.bows as Bow[];
// 距離の欄(数の枠の後ろ)。
const DISTANCE_SLOTS = [302, 303];

const levelZ = Array.from(
  { length: LEVELS },
  (_, i) => -4 + (8 * i) / (LEVELS - 1),
);
const levels = levelZ.map((z) => LEVEL_MEDIAN * Math.exp(LEVEL_LOG_SD * z));
const levelLp = (() => {
  const lp = levelZ.map((z) => -0.5 * z * z);
  const norm = logSumExp(lp);
  return lp.map((v) => v - norm);
})();

function logSumExp(values: ArrayLike<number>): number {
  let top = -Infinity;
  for (let i = 0; i < values.length; i++) top = Math.max(top, values[i]);
  if (top === -Infinity) return -Infinity;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += Math.exp(values[i] - top);
  return top + Math.log(sum);
}

type Tables = {
  faces: number;
  // π(c | a, d, G) (的の候補, 距離, レベル, 13)。的にない値とBLANKは0。
  table: Float64Array;
  // 書かれた点数(12)ごとの π / q。(的の候補×距離×レベル, 12)
  // 点数(クラス)ごとに、(的, 距離, レベル)の順に並べる(同じクラスの値を続けて読むため)。
  ratio: Float64Array;
  // 的の候補ごとに、面にある書かれた点数。(的の候補, 12)
  faceLabels: Float64Array;
  names: string[];
};

const q = (() => {
  const w = (data.written as number[])
    .slice(0, WRITTEN)
    .map((v) => Math.max(v, FLOOR));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
})();

const tablesCache = new Map<Format, Tables>();
function tablesOf(format: Format): Tables {
  const cached = tablesCache.get(format);
  if (cached) return cached;
  const candidates = data.candidates[format];
  const faces = candidates.length;
  const table = new Float64Array(faces * DISTANCES * LEVELS * CLASSES);
  const labelOf = (label: string) =>
    LABELS.indexOf(label as (typeof LABELS)[number]);
  candidates.forEach((candidate, a) => {
    const classes = candidate.labels.map(labelOf);
    for (let d = 0; d < DISTANCES; d++) {
      for (let g = 0; g < LEVELS; g++) {
        const spread = (levels[g] * (d + 1)) / 70;
        let previous = 0;
        classes.forEach((c, k) => {
          const inside =
            k < candidate.radii.length
              ? 1 - 2 ** -(((2 * candidate.radii[k]) / spread) ** 2)
              : 1;
          table[((a * DISTANCES + d) * LEVELS + g) * CLASSES + c] =
            inside - previous;
          previous = inside;
        });
      }
    }
  });
  const cells = faces * DISTANCES * LEVELS;
  const ratio = new Float64Array(cells * WRITTEN);
  for (let k = 0; k < cells; k++)
    for (let c = 0; c < WRITTEN; c++)
      ratio[c * cells + k] = table[k * CLASSES + c] / q[c];
  const faceLabels = new Float64Array(faces * WRITTEN);
  for (let a = 0; a < faces; a++)
    for (let c = 0; c < WRITTEN; c++) {
      let any = false;
      for (let k = 0; k < DISTANCES * LEVELS; k++)
        if (table[(a * DISTANCES * LEVELS + k) * CLASSES + c] > 0) any = true;
      faceLabels[a * WRITTEN + c] = any ? 1 : 0;
    }
  const result = {
    faces,
    table,
    ratio,
    faceLabels,
    names: candidates.map((c) => c.name),
  };
  tablesCache.set(format, result);
  return result;
}

// 単位ごとの矢の枠。フィールドは行(区画×12)、そのほかは区画。
function unitsOf(format: Format): number[][] {
  if (format === "field") {
    return Array.from({ length: BLOCKS * FRAME_ROWS }, (_, u) =>
      Array.from({ length: ROW_ARROWS }, (_, a) =>
        arrowIndex(Math.floor(u / FRAME_ROWS), u % FRAME_ROWS, a),
      ),
    );
  }
  return Array.from({ length: BLOCKS }, (_, b) =>
    Array.from(
      { length: N_ARROWS / BLOCKS },
      (_, i) => b * (N_ARROWS / BLOCKS) + i,
    ),
  );
}

// 区画の距離の尤度 D_u(d) = p(なし) + p(d) / freq(d)(書かれていないと読むほど1に近い)。(区画, 距離)
export function distanceLikelihood(numberLogProbs: Float32Array): Float64Array {
  const digits = new Float32Array(2 * 44);
  DISTANCE_SLOTS.forEach((slot, i) => {
    digits.set(numberLogProbs.subarray(slot * 44, (slot + 1) * 44), i * 44);
  });
  const table = createNumberTable(digits, 2);
  const counts = (data.distanceCounts as number[])
    .slice(1, DISTANCES + 1)
    .map((v) => v + 1);
  const total = counts.reduce((a, b) => a + b, 0);
  const out = new Float64Array(2 * DISTANCES);
  for (let u = 0; u < 2; u++)
    for (let d = 0; d < DISTANCES; d++)
      out[u * DISTANCES + d] =
        Math.exp(table.lp(u, NONE)) +
        Math.exp(table.lp(u, d + 1)) / (counts[d] / total);
  return out;
}

type Unit = {
  index: number;
  // (的の候補, 距離) の事後確率
  joint: Float64Array;
};

export type Attributes = {
  format: Format;
  bow: Bow;
  formatProbs: number[];
  bowProbs: number[];
  units: Unit[];
  faces: string[];
  allowed: boolean[]; // (144×13)
  prior: Float64Array; // (144×13)
  // 単位の、出力する距離(m)と的の候補の番号。
  chosen(unit: Unit): { distance: number; face: number };
};

// arrowLogProbs: (144×13)、scores: 種別ごとのT(f)、likelihood: 区画の距離の尤度(屋外と室内だけ)。
export function inferAttributes(
  arrowLogProbs: Float32Array,
  scores: Record<Format, number>,
  likelihood: Float64Array | null,
): Attributes {
  const lp = Float64Array.from(arrowLogProbs);
  const p = Float64Array.from(lp, Math.exp);
  const shot = new Array<boolean>(N_ARROWS);
  for (let i = 0; i < N_ARROWS; i++) {
    let best = 0;
    for (let c = 1; c < CLASSES; c++)
      if (lp[i * CLASSES + c] > lp[i * CLASSES + best]) best = c;
    shot[i] = best !== BLANK;
  }
  const joint = FORMATS.map(() => BOWS.map(() => -Infinity));
  type State = {
    units: number[][];
    flatAt(i: number, k: number): number;
    loglik: Float64Array; // (U, A, D, G)
    ratios: Float64Array;
    z: Float64Array[]; // 弓種ごと (U, G)
    lj: Float64Array[]; // 弓種ごと (G)
  };
  const states: Record<string, State> = {};
  FORMATS.forEach((format, fi) => {
    const t = tablesOf(format);
    const units = unitsOf(format);
    const adg = t.faces * DISTANCES * LEVELS;
    // flat(i, k) = max(p_blank + Σ_c p[i,c] * ratio[k,c], FLOOR)。書かれた点数の確率が極めて小さい矢の枠は、その項を省く。
    const active: Int32Array[] = [];
    for (let i = 0; i < N_ARROWS; i++) {
      const classes: number[] = [];
      for (let c = 0; c < WRITTEN; c++)
        if (p[i * CLASSES + c] > ACTIVE_MIN) classes.push(c);
      active.push(Int32Array.from(classes));
    }
    const flatAt = (i: number, k: number) => {
      let sum = p[i * CLASSES + BLANK];
      for (const c of active[i])
        sum += p[i * CLASSES + c] * t.ratio[c * adg + k];
      return Math.max(sum, FLOOR);
    };
    const U = units.length;
    const ratio = t.ratio;
    // 単位の矢の log m_i の和。書かれた点数の確率が無い矢の枠は、全ての (的, 距離, レベル) で同じ値なので、定数として足す。
    // 残りは、6本ずつ掛けてから対数を取る(対数の計算を減らす)。
    const loglik = new Float64Array(U * adg);
    const product = new Float64Array(adg);
    const sums = new Float64Array(adg);
    units.forEach((slots, u) => {
      const live: number[] = [];
      let constant = 0;
      for (const i of slots) {
        if (active[i].length === 0)
          constant += Math.log(Math.max(p[i * CLASSES + BLANK], FLOOR));
        else live.push(i);
      }
      for (let g0 = 0; g0 < live.length; g0 += GROUP) {
        product.fill(1);
        for (let n = g0; n < Math.min(g0 + GROUP, live.length); n++) {
          const i = live[n];
          const pb = p[i * CLASSES + BLANK];
          const classes = active[i];
          const m = classes.length;
          sums.fill(pb);
          for (let j = 0; j < m; j++) {
            const weight = p[i * CLASSES + classes[j]];
            const row = classes[j] * adg;
            for (let k = 0; k < adg; k++) sums[k] += weight * ratio[row + k];
          }
          for (let k = 0; k < adg; k++) {
            const sum = sums[k];
            product[k] *= sum > FLOOR ? sum : FLOOR;
          }
        }
        for (let k = 0; k < adg; k++)
          loglik[u * adg + k] += Math.log(product[k]);
      }
      for (let k = 0; k < adg; k++) loglik[u * adg + k] += constant;
    });
    const onFace = new Float64Array(N_ARROWS * t.faces);
    for (let i = 0; i < N_ARROWS; i++)
      for (let a = 0; a < t.faces; a++) {
        let sum = p[i * CLASSES + BLANK];
        for (let c = 0; c < WRITTEN; c++)
          sum += p[i * CLASSES + c] * t.faceLabels[a * WRITTEN + c];
        onFace[i * t.faces + a] = Math.log(Math.max(sum, FLOOR));
      }
    const x = new Float64Array(U * adg);
    units.forEach((slots, u) => {
      for (let a = 0; a < t.faces; a++) {
        let feasibility = 0;
        for (const i of slots) feasibility += onFace[i * t.faces + a];
        for (let d = 0; d < DISTANCES; d++) {
          const distance =
            format !== "field" && likelihood
              ? Math.log(Math.max(likelihood[u * DISTANCES + d], FLOOR))
              : 0;
          for (let g = 0; g < LEVELS; g++) {
            const k = (a * DISTANCES + d) * LEVELS + g;
            x[u * adg + k] = loglik[u * adg + k] + distance + feasibility;
          }
        }
      }
    });
    const top = new Float64Array(U * LEVELS).fill(-Infinity);
    for (let u = 0; u < U; u++)
      for (let k = 0; k < adg; k++) {
        const g = k % LEVELS;
        top[u * LEVELS + g] = Math.max(top[u * LEVELS + g], x[u * adg + k]);
      }
    const ratios = new Float64Array(U * adg);
    for (let u = 0; u < U; u++)
      for (let k = 0; k < adg; k++)
        ratios[u * adg + k] = Math.exp(
          x[u * adg + k] - top[u * LEVELS + (k % LEVELS)],
        );
    const zs: Float64Array[] = [];
    const ljs: Float64Array[] = [];
    BOWS.forEach((bow, bi) => {
      const prior = data.pairPrior[format][bow] as number[][];
      const z = new Float64Array(U * LEVELS);
      for (let u = 0; u < U; u++)
        for (let a = 0; a < t.faces; a++)
          for (let d = 0; d < DISTANCES; d++) {
            const w = prior[a][d];
            if (w === 0) continue;
            const base = u * adg + (a * DISTANCES + d) * LEVELS;
            for (let g = 0; g < LEVELS; g++)
              z[u * LEVELS + g] += ratios[base + g] * w;
          }
      const lj = new Float64Array(LEVELS);
      for (let g = 0; g < LEVELS; g++) {
        let sum = levelLp[g];
        for (let u = 0; u < U; u++)
          sum += top[u * LEVELS + g] + Math.log(z[u * LEVELS + g]);
        lj[g] = sum;
      }
      joint[fi][bi] = scores[format] + logSumExp(lj);
      zs.push(z);
      ljs.push(lj);
    });
    states[format] = { units, flatAt, loglik, ratios, z: zs, lj: ljs };
  });
  const all = joint.flat();
  const norm = logSumExp(all);
  const jointNorm = joint.map((row) => row.map((v) => v - norm));
  const formatProbs = jointNorm.map((row) => Math.exp(logSumExp(row)));
  const bowProbs = BOWS.map((_, bi) =>
    Math.exp(logSumExp(jointNorm.map((row) => row[bi]))),
  );
  const argmax = (v: number[]) => v.indexOf(Math.max(...v));
  const fi = argmax(formatProbs);
  const format = FORMATS[fi];
  const t = tablesOf(format);
  const { units, flatAt, loglik, ratios, z, lj } = states[format];
  const adg = t.faces * DISTANCES * LEVELS;
  const U = units.length;
  const rowNorm = logSumExp(jointNorm[fi]);
  const weightB = jointNorm[fi].map((v) => Math.exp(v - rowNorm));
  const post = new Float64Array(U * t.faces * DISTANCES);
  BOWS.forEach((bow, bi) => {
    const prior = data.pairPrior[format][bow] as number[][];
    const norm2 = logSumExp(lj[bi]);
    const level = Float64Array.from(lj[bi], (v) => Math.exp(v - norm2));
    for (let u = 0; u < U; u++)
      for (let a = 0; a < t.faces; a++)
        for (let d = 0; d < DISTANCES; d++) {
          let sum = 0;
          const base = u * adg + (a * DISTANCES + d) * LEVELS;
          for (let g = 0; g < LEVELS; g++)
            sum += ratios[base + g] * (level[g] / z[bi][u * LEVELS + g]);
          post[(u * t.faces + a) * DISTANCES + d] +=
            weightB[bi] * prior[a][d] * sum;
        }
  });
  // 選んだ (a, d)。
  const chosenA = new Int32Array(U);
  const chosenD = new Int32Array(U);
  for (let u = 0; u < U; u++) {
    let bestA = 0;
    let bestSum = -Infinity;
    for (let a = 0; a < t.faces; a++) {
      let sum = 0;
      for (let d = 0; d < DISTANCES; d++)
        sum += post[(u * t.faces + a) * DISTANCES + d];
      if (sum > bestSum) {
        bestSum = sum;
        bestA = a;
      }
    }
    let bestD = 0;
    for (let d = 1; d < DISTANCES; d++)
      if (
        post[(u * t.faces + bestA) * DISTANCES + d] >
        post[(u * t.faces + bestA) * DISTANCES + bestD]
      )
        bestD = d;
    chosenA[u] = bestA;
    chosenD[u] = bestD;
  }
  const unitOf = new Int32Array(N_ARROWS);
  for (let i = 0; i < N_ARROWS; i++)
    unitOf[i] =
      Math.floor(i / (N_ARROWS / BLOCKS)) * (U / BLOCKS) + U / BLOCKS - 1;
  units.forEach((slots, u) => {
    for (const i of slots) unitOf[i] = u;
  });
  const chosenSum = new Float64Array(LEVELS);
  for (let u = 0; u < U; u++) {
    const k0 = (chosenA[u] * DISTANCES + chosenD[u]) * LEVELS;
    for (let g = 0; g < LEVELS; g++) chosenSum[g] += loglik[u * adg + k0 + g];
  }
  const prior = new Float64Array(N_ARROWS * CLASSES);
  const allowed = new Array<boolean>(N_ARROWS * CLASSES).fill(false);
  const level = new Float64Array(LEVELS);
  for (let i = 0; i < N_ARROWS; i++) {
    const u = unitOf[i];
    const k0 = (chosenA[u] * DISTANCES + chosenD[u]) * LEVELS;
    for (let g = 0; g < LEVELS; g++)
      level[g] = levelLp[g] + chosenSum[g] - Math.log(flatAt(i, k0 + g));
    const norm3 = logSumExp(level);
    for (let g = 0; g < LEVELS; g++) {
      const w = Math.exp(level[g] - norm3);
      const tb = (k0 + g) * CLASSES;
      for (let c = 0; c < CLASSES; c++) {
        const v = t.table[tb + c];
        prior[i * CLASSES + c] += v * w;
        if (v > 0) allowed[i * CLASSES + c] = true;
      }
    }
    allowed[i * CLASSES + BLANK] = true;
    for (let c = 0; c < CLASSES; c++)
      prior[i * CLASSES + c] = Math.max(prior[i * CLASSES + c], PRIOR_FLOOR);
    // BLANKの項は、書かれた値の項の平均にする。
    let weighted = 0;
    let sum = 0;
    for (let c = 0; c < BLANK; c++)
      if (allowed[i * CLASSES + c]) {
        weighted += prior[i * CLASSES + c];
        sum += prior[i * CLASSES + c] * Math.log(prior[i * CLASSES + c]);
      }
    prior[i * CLASSES + BLANK] = Math.exp(sum / weighted);
  }
  const withShot: Unit[] = [];
  for (let u = 0; u < U; u++) {
    if (!units[u].some((i) => shot[i])) continue;
    withShot.push({
      index: u,
      joint: post.subarray(
        u * t.faces * DISTANCES,
        (u + 1) * t.faces * DISTANCES,
      ),
    });
  }
  return {
    format,
    bow: BOWS[argmax(bowProbs)],
    formatProbs,
    bowProbs,
    units: withShot,
    faces: t.names,
    allowed,
    prior,
    chosen(unit) {
      let best = 0;
      for (let k = 1; k < unit.joint.length; k++)
        if (unit.joint[k] > unit.joint[best]) best = k;
      const distance = (best % DISTANCES) + 1;
      let face = 0;
      let faceBest = -Infinity;
      for (let a = 0; a < t.faces; a++) {
        let sum = 0;
        for (let d = 0; d < DISTANCES; d++)
          sum += unit.joint[a * DISTANCES + d];
        if (sum > faceBest) {
          faceBest = sum;
          face = a;
        }
      }
      return { distance, face };
    },
  };
}
