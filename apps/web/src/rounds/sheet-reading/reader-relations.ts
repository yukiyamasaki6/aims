// 後段の読みの、枠と規則(関係)。研究側(aims-lab)の stage4 の table と rules の移植である。
// 数の枠の並びは、研究側が書き出した表(reader-weights.json の slots)から作る。
import weights from "./reader-weights.json";

export const BLOCKS = 2;
export const FRAME_ROWS = 12;
export const ROW_ARROWS = 6;
const GROUP_ARROWS = 3;
export const N_ARROWS = BLOCKS * FRAME_ROWS * ROW_ARROWS;
// 出力のクラス。X、10〜1、M、矢なし。
export const LABELS = [
  "X",
  "10",
  "9",
  "8",
  "7",
  "6",
  "5",
  "4",
  "3",
  "2",
  "1",
  "M",
  "BLANK",
] as const;
export const CLASSES = LABELS.length;
export const BLANK = CLASSES - 1;

export type Competition = "outdoor" | "indoor" | "field";
export const COMPETITIONS: readonly Competition[] = [
  "outdoor",
  "indoor",
  "field",
];
// 区画ごとの印刷のエンドの形。3: 1行3射で1行に1エンド、v6: 1行3射で縦に2行で1エンド、h6: 1行6射で1行に1エンド。
type EndForm = "3" | "v6" | "h6";
export type Ends = readonly [EndForm, EndForm];
const FORMS: readonly EndForm[] = ["v6", "3", "h6"];
export const ENDS_CHOICES: readonly Ends[] = FORMS.flatMap((a) =>
  FORMS.map((b): Ends => [a, b]),
);

export const KINDS: readonly string[] = weights.kinds;

const slotIndex = new Map(
  weights.slots.map((s, i) => [s.map((v) => v ?? "n").join("|"), i]),
);
function numberIndex(
  kind: string,
  unit: number | null = null,
  end: number | null = null,
  index = 0,
): number {
  const found = slotIndex.get([kind, unit ?? "n", end ?? "n", index].join("|"));
  if (found === undefined)
    throw new Error(`枠がありません: ${kind} ${unit} ${end}`);
  return found;
}
export const kindOf = (slot: number): string =>
  weights.slots[slot][0] as string;
export const arrowIndex = (b: number, r: number, a: number) =>
  (b * FRAME_ROWS + r) * ROW_ARROWS + a;

const POINTS: Record<string, number> = {
  X: 10,
  "10": 10,
  "9": 9,
  "8": 8,
  "7": 7,
  "6": 6,
  "5": 5,
  "4": 4,
  "3": 3,
  "2": 2,
  "1": 1,
  M: 0,
};
const FIRST: Record<Competition, readonly string[]> = {
  outdoor: ["X", "10"],
  indoor: ["10"],
  field: ["6"],
};
const SECOND: Record<Competition, readonly string[]> = {
  outdoor: ["X"],
  indoor: ["9"],
  field: ["5"],
};
const SECOND_KIND: Record<Competition, string> = {
  outdoor: "x",
  indoor: "9",
  field: "9",
};

export type Quantity = "sum" | "first" | "second" | "hit";
export const ROW_MAX: Record<Quantity, number> = {
  sum: 360,
  first: 36,
  second: 36,
  hit: 36,
};

// 矢1本の値(13クラス)が各量に足す値。
export function contributions(tau: Competition): Record<Quantity, Int32Array> {
  const of = (f: (label: string) => number) => Int32Array.from(LABELS, f);
  return {
    sum: of((l) => POINTS[l] ?? 0),
    first: of((l) => (FIRST[tau].includes(l) ? 1 : 0)),
    second: of((l) => (SECOND[tau].includes(l) ? 1 : 0)),
    hit: of((l) => (l !== "BLANK" && l !== "M" ? 1 : 0)),
  };
}

// 数の枠 slot の値は、arrows の矢の量の和に rows の枠の値を足したもの。
export type Relation = {
  slot: number;
  quantity: Quantity;
  arrows: readonly number[];
  rows: readonly number[];
};

const range = (a: number, b: number) =>
  Array.from({ length: b - a }, (_, i) => a + i);
const rowsOf = (b: number, start: number, stop: number) =>
  range(start, stop).flatMap((r) =>
    range(0, ROW_ARROWS).map((a) => arrowIndex(b, r, a)),
  );

function endGroups(form: EndForm): number[][] {
  if (form === "3") return range(0, FRAME_ROWS).map((r) => [2 * r]);
  if (form === "v6")
    return range(0, FRAME_ROWS / 2).map((e) => [4 * e, 4 * e + 2]);
  return range(0, FRAME_ROWS).map((r) => [2 * r, 2 * r + 1]);
}
const endRows = (form: EndForm) =>
  endGroups(form).map((g): [number, number] => [
    Math.floor(g[0] / 2),
    Math.floor(g[g.length - 1] / 2),
  ]);

// 形に使わない矢の枠(1行3射の紙の列3〜5)。
export function unusedArrows(ends: Ends): boolean[] {
  const out = new Array<boolean>(N_ARROWS).fill(false);
  ends.forEach((form, b) => {
    if (form === "h6") return;
    for (let r = 0; r < FRAME_ROWS; r++)
      for (let a = GROUP_ARROWS; a < ROW_ARROWS; a++)
        out[arrowIndex(b, r, a)] = true;
  });
  return out;
}

// 矢の確率(144×13)から、試す印刷のエンドの形の組。列3〜5に矢が読めれば h6 だけ、なければ v6 と 3。
export function plausibleEnds(probs: Float64Array): Ends[] {
  const shot = (i: number) => {
    let best = 0;
    for (let c = 1; c < CLASSES; c++)
      if (probs[i * CLASSES + c] > probs[i * CLASSES + best]) best = c;
    return best !== BLANK;
  };
  const forms = range(0, BLOCKS).map((b) =>
    range(0, FRAME_ROWS).some((r) =>
      range(GROUP_ARROWS, ROW_ARROWS).some((a) => shot(arrowIndex(b, r, a))),
    )
      ? (["h6"] as EndForm[])
      : (["v6", "3"] as EndForm[]),
  );
  return forms[0].flatMap((x) => forms[1].map((y): Ends => [x, y]));
}

export function relations(tau: Competition, ends: Ends): Relation[] {
  const second = SECOND_KIND[tau];
  const out: Relation[] = [];
  const add = (
    slot: number,
    quantity: Quantity,
    arrows: readonly number[],
    rows: readonly number[] = [],
  ) => out.push({ slot, quantity, arrows, rows });
  for (let b = 0; b < BLOCKS; b++) {
    if (ends[b] !== "h6") {
      for (let r = 0; r < FRAME_ROWS; r++) {
        const three = range(0, GROUP_ARROWS).map((a) => arrowIndex(b, r, a));
        add(numberIndex("sum3", b, r), "sum", three);
        add(numberIndex("count3_10", b, r), "first", three);
        if (tau === "outdoor")
          add(numberIndex("count3_x", b, r), "second", three);
      }
    }
    const groups = endGroups(ends[b]);
    endRows(ends[b]).forEach(([first, last], i) => {
      const end = groups[i].flatMap((k) =>
        range(0, GROUP_ARROWS).map((a) =>
          arrowIndex(b, Math.floor(k / 2), (k % 2) * GROUP_ARROWS + a),
        ),
      );
      add(numberIndex("end", b, first), "sum", end);
      add(numberIndex("cum", b, first), "sum", rowsOf(b, 0, last + 1));
      add(numberIndex("count_10", b, first), "first", end);
      add(numberIndex(`count_${second}`, b, first), "second", end);
    });
  }
  const kinds: [Quantity, string, string][] = [
    ["sum", "dist", "grand"],
    ["first", "dist_count_10", "grand_count_10"],
    ["second", `dist_count_${second}`, `grand_count_${second}`],
    ["hit", "dist_hit", "hit"],
  ];
  const both = range(0, BLOCKS).flatMap((b) => rowsOf(b, 0, FRAME_ROWS));
  for (const [quantity, dist, grand] of kinds) {
    for (let b = 0; b < BLOCKS; b++)
      add(numberIndex(dist, b), quantity, rowsOf(b, 0, FRAME_ROWS));
    // 前の用紙の部の行(行の番号が負)を足す。
    add(
      numberIndex(grand),
      quantity,
      both,
      range(-7, 0).map((r) => numberIndex(dist, r)),
    );
  }
  return out;
}
