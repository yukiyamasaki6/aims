// 矢の読み(足し合わせ)の、認識の確率だけで決まる値。研究側(aims-lab)の stage4 の soft の移植である。
// 矢iの点数cのスコアは log P(s_i=c|字) + Σ_{関係k∋i} m_{k→i}(c) + β·log π̂_{d(i)}(c)。
// m_{k→i}(c) = log(1+(e^λ−1)·E)、E = Σ_r P(他の部分和=r)·P(v_k=f_k(c,r))。
import { createNumberTable, NONE, type NumberTable } from "./number-table";
import {
  BLANK,
  BLOCKS,
  CLASSES,
  COMPETITIONS,
  type Competition,
  contributions,
  ENDS_CHOICES,
  type Ends,
  KINDS,
  kindOf,
  N_ARROWS,
  plausibleEnds,
  type Relation,
  ROW_MAX,
  relations,
  unusedArrows,
} from "./reader-relations";

const LAMBDA_MAX = 30;
const PER_BLOCK = N_ARROWS / BLOCKS;

export type Strengths = {
  lam: Record<string, number>;
  beta: number;
  a: number;
};

function convolve(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    if (x === 0) continue;
    for (let j = 0; j < b.length; j++) out[i + j] += x * b[j];
  }
  return out;
}

// out[k] = Σ_j a[k+j]·v[j](numpyのcorrelate "valid")。aはvより短くない。
function correlate(a: Float64Array, v: Float64Array): Float64Array {
  const out = new Float64Array(a.length - v.length + 1);
  // vが0の項は省く(足す順は同じなので、結果は変わらない)。
  for (let j = 0; j < v.length; j++) {
    const weight = v[j];
    if (weight === 0) continue;
    for (let k = 0; k < out.length; k++) out[k] += a[k + j] * weight;
  }
  return out;
}

type Node = { values: Float64Array; next: Map<number, Node> };

// 足す値(量と競技で決まる)が同じ関係で共有する、矢ごとの (矢, 足す値) の確率と、先頭からの和の分布。
class Arrows {
  readonly top: number;
  readonly steps: Float64Array[];
  private readonly root: Node = { values: Float64Array.of(1), next: new Map() };
  constructor(
    p: Float64Array,
    readonly weight: Int32Array,
  ) {
    this.top = Math.max(...weight);
    this.steps = [];
    for (let i = 0; i < N_ARROWS; i++) {
      const s = new Float64Array(this.top + 1);
      for (let c = 0; c < CLASSES; c++) s[weight[c]] += p[i * CLASSES + c];
      this.steps.push(s);
    }
  }
  // 先頭 j 本(j = 0〜n)の和の分布。
  prefix(arrows: readonly number[]): Float64Array[] {
    let node = this.root;
    const out = [node.values];
    for (const i of arrows) {
      let found = node.next.get(i);
      if (!found) {
        found = {
          values: convolve(node.values, this.steps[i]),
          next: new Map(),
        };
        node.next.set(i, found);
      }
      node = found;
      out.push(node.values);
    }
    return out;
  }
}

type Solved = {
  // 矢ごとのE(関係の矢の数×13)。全体の確率だけを求めるときはnull。
  each: Float64Array[] | null;
  total: number;
  values: Float64Array | null;
};

function solveRelation(
  shared: Arrows,
  p: Float64Array,
  relation: Relation,
  table: NumberTable,
  match: boolean,
): Solved {
  const { arrows, rows, slot, quantity } = relation;
  const n = arrows.length;
  const { top, weight } = shared;
  const blank = arrows.map((i) => p[i * CLASSES + BLANK]);
  const prefix = shared.prefix(arrows);
  const limit = ROW_MAX[quantity];
  let after = table.probs(slot, n * top + rows.length * limit + 1);
  let values = prefix[n];
  let rowsNone = 1;
  for (const row of rows) {
    const q = Float64Array.from(table.probs(row, limit + 1));
    const none = Math.exp(table.lp(row, NONE));
    q[0] += none;
    rowsNone *= none;
    after = correlate(after, q);
    if (match) values = convolve(values, q);
  }
  const blankProduct = blank.reduce((x, y) => x * y, 1);
  const empty = rowsNone * Math.exp(table.lp(slot, 0));
  if (!match) {
    let dot = 0;
    for (let i = 0; i < prefix[n].length; i++) dot += prefix[n][i] * after[i];
    return {
      each: null,
      total: Math.max(dot - blankProduct * empty, 0),
      values: null,
    };
  }
  const each: Float64Array[] = new Array(n);
  for (let j = n - 1; j >= 0; j--) {
    each[j] = correlate(after, prefix[j]);
    after = correlate(after, shared.steps[arrows[j]]);
  }
  const out = each.map((e) => Float64Array.from(weight, (w) => e[w]));
  let before = 1;
  const behind = new Array<number>(n).fill(1);
  for (let j = n - 2; j >= 0; j--) behind[j] = behind[j + 1] * blank[j + 1];
  for (let j = 0; j < n; j++) {
    out[j][BLANK] -= before * behind[j] * empty;
    before *= blank[j];
    for (let c = 0; c < CLASSES; c++) out[j][c] = Math.max(out[j][c], 0);
  }
  const total = after[0] - blankProduct * empty;
  const copy = Float64Array.from(values);
  copy[0] -= blankProduct * rowsNone;
  for (let i = 0; i < copy.length; i++) copy[i] = Math.max(copy[i], 0);
  return { each: out, total: Math.max(total, 0), values: copy };
}

const variantKey = (tau: Competition, ends: Ends) => `${tau}|${ends.join()}`;
const relationCache = new Map<string, Relation[]>();
function relationsOf(tau: Competition, ends: Ends): Relation[] {
  const key = variantKey(tau, ends);
  let found = relationCache.get(key);
  if (!found) {
    found = relations(tau, ends);
    relationCache.set(key, found);
  }
  return found;
}

// 1枚の用紙の確率(144×13)と数の枠の表から、関係を解く。同じ関係は、競技をまたいでも、足す値が同じなら1度だけ解く。
class Sheet {
  private readonly shared = new Map<string, Arrows>();
  private readonly solved = new Map<string, Solved>();
  constructor(
    readonly p: Float64Array,
    readonly table: NumberTable,
  ) {}
  solve(tau: Competition, ends: Ends, match: boolean): Solved[] {
    const weights = contributions(tau);
    return relationsOf(tau, ends).map((r) => {
      const weight = weights[r.quantity];
      const kind = weight.join();
      let arrows = this.shared.get(kind);
      if (!arrows) {
        arrows = new Arrows(this.p, weight);
        this.shared.set(kind, arrows);
      }
      const key = `${r.slot}|${r.quantity}|${r.arrows.join()}|${r.rows.join()}|${kind}|${match}`;
      let found = this.solved.get(key);
      if (!found) {
        found = solveRelation(arrows, this.p, r, this.table, match);
        this.solved.set(key, found);
      }
      return found;
    });
  }
}

const logMessage = (lam: number, match: number) =>
  Math.log1p(Math.expm1(Math.min(lam, LAMBDA_MAX)) * match);

type Variant = { competition: Competition; ends: Ends };

function scoreOf(sheet: Sheet, variant: Variant, strengths: Strengths): number {
  const solved = sheet.solve(variant.competition, variant.ends, false);
  return relationsOf(variant.competition, variant.ends).reduce(
    (sum, r, i) =>
      sum + logMessage(strengths.lam[kindOf(r.slot)], solved[i].total),
    0,
  );
}

// 競技ごとの、数の欄との一致の確からしさ(区画ごとの印刷のエンドの形は、最も一致するもの)。
export function competitionScores(
  arrowLogProbs: Float32Array,
  numberLogProbs: Float32Array,
  strengths: Strengths,
): Record<Competition, number> {
  const p = Float64Array.from(arrowLogProbs, Math.exp);
  const sheet = new Sheet(
    p,
    createNumberTable(numberLogProbs, numberLogProbs.length / 44),
  );
  const out = {} as Record<Competition, number>;
  for (const tau of COMPETITIONS) {
    out[tau] = Math.max(
      ...ENDS_CHOICES.map((ends) =>
        scoreOf(sheet, { competition: tau, ends }, strengths),
      ),
    );
  }
  return out;
}

export type Evidence = {
  competition: Competition;
  ends: Ends;
  logProbs: Float64Array; // (144, 13)
  prior: Float64Array; // (144, 13)
  share: Float64Array; // (144, 13)
  arrows: Int32Array; // (組,)
  match: Float64Array; // (組, 13)
  sizes: number[]; // (関係,)
  kinds: Int32Array; // (関係,)
  total: Float64Array; // (関係,)
  cell: Float64Array; // (関係,) 数の欄の最も確からしい値の確率
  slots: number[]; // (関係,)
  numbers: Int32Array; // 数の欄を自分の頭で読んだ値(「なし」は-1)
};

// allowed(144×13)があれば、矢の確率をその候補に制限して正規化する。priorがなければ、同じ距離の自分以外の矢の割合を平滑化したもの。
export function buildEvidence(
  arrowLogProbs: Float32Array,
  numberLogProbs: Float32Array,
  strengths: Strengths,
  options: {
    allowed?: boolean[];
    prior?: Float64Array;
    competition?: Competition;
  } = {},
): Evidence {
  let lp = Float64Array.from(arrowLogProbs);
  if (options.allowed) {
    for (let i = 0; i < N_ARROWS; i++) {
      let norm = -Infinity;
      for (let c = 0; c < CLASSES; c++) {
        if (!options.allowed[i * CLASSES + c]) lp[i * CLASSES + c] = -Infinity;
        else norm = Math.max(norm, lp[i * CLASSES + c]);
      }
      let sum = 0;
      for (let c = 0; c < CLASSES; c++)
        sum += Math.exp(lp[i * CLASSES + c] - norm);
      const log = norm + Math.log(sum);
      for (let c = 0; c < CLASSES; c++) lp[i * CLASSES + c] -= log;
    }
  }
  let p = Float64Array.from(lp, Math.exp);
  const table = createNumberTable(numberLogProbs, numberLogProbs.length / 44);
  let sheet = new Sheet(p, table);
  // 競技と形を、全体の確率だけで選ぶ(形は、列3〜5に矢が読めるかで絞る)。
  const tried = plausibleEnds(p);
  let best: Variant | null = null;
  let bestScore = -Infinity;
  for (const competition of options.competition
    ? [options.competition]
    : COMPETITIONS) {
    for (const ends of tried) {
      const score = scoreOf(sheet, { competition, ends }, strengths);
      if (score > bestScore) {
        bestScore = score;
        best = { competition, ends };
      }
    }
  }
  const { competition, ends } = best as Variant;
  const unused = unusedArrows(ends);
  if (unused.some(Boolean)) {
    lp = Float64Array.from(lp);
    for (let i = 0; i < N_ARROWS; i++) {
      if (!unused[i]) continue;
      for (let c = 0; c < CLASSES; c++) lp[i * CLASSES + c] = -Infinity;
      lp[i * CLASSES + BLANK] = 0;
    }
    p = Float64Array.from(lp, Math.exp);
    sheet = new Sheet(p, table);
  }
  const solved = sheet.solve(competition, ends, true);
  const rels = relationsOf(competition, ends);
  let prior = options.prior;
  let share = prior;
  if (!prior) {
    const a = strengths.a;
    prior = new Float64Array(N_ARROWS * CLASSES);
    share = new Float64Array(N_ARROWS * CLASSES);
    const sums = new Float64Array(BLOCKS * CLASSES);
    for (let i = 0; i < N_ARROWS; i++)
      for (let c = 0; c < CLASSES; c++)
        sums[Math.floor(i / PER_BLOCK) * CLASSES + c] += p[i * CLASSES + c];
    for (let i = 0; i < N_ARROWS; i++) {
      const b = Math.floor(i / PER_BLOCK);
      const others = new Float64Array(CLASSES);
      let total = 0;
      for (let c = 0; c < CLASSES; c++) {
        others[c] = Math.max(sums[b * CLASSES + c] - p[i * CLASSES + c], 0);
        total += others[c];
      }
      for (let c = 0; c < CLASSES; c++) {
        prior[i * CLASSES + c] = (others[c] + a) / (total + CLASSES * a);
        share[i * CLASSES + c] = (others[c] + 1) / (total + CLASSES);
      }
    }
  }
  const arrows: number[] = [];
  const match: number[] = [];
  rels.forEach((r, i) => {
    r.arrows.forEach((arrow, j) => {
      arrows.push(arrow);
      match.push(...(solved[i].each as Float64Array[])[j]);
    });
  });
  return {
    competition,
    ends,
    logProbs: lp,
    prior,
    share: share as Float64Array,
    arrows: Int32Array.from(arrows),
    match: Float64Array.from(match),
    sizes: rels.map((r) => r.arrows.length),
    kinds: Int32Array.from(rels, (r) => KINDS.indexOf(kindOf(r.slot))),
    total: Float64Array.from(solved, (s) => s.total),
    cell: Float64Array.from(rels, (r) => Math.exp(table.max[r.slot])),
    slots: rels.map((r) => r.slot),
    numbers: Int32Array.from(table.best, (v) => (v === NONE ? -1 : v)),
  };
}
