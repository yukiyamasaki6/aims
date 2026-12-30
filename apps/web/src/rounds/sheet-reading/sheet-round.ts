import type { SheetRoundInput } from "../rules";

// 写真の読みの結果(Workerから受ける)。矢は枠ごとのクラス(144。区画、行、列の順)、区画(フィールドは行)ごとの距離と的。
export type SheetRead = {
  arrows: ArrayLike<number>;
  format: "outdoor" | "indoor" | "field";
  bow: "recurve" | "compound" | "barebow";
  // 矢のある単位だけ。indexは区画(フィールドは区画×12+行)、faceは的の候補の名前。
  units: { index: number; distance: number; face: string }[];
  // 年、月、日。読めなければnull。
  date: [number, number, number] | null;
};

const LABELS = ["X", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1", "M"];
const BLANK = 12;
const ROWS = 12;
const COLUMNS = 6;
const SHORT_COLUMNS = 3;

// 的の候補の名前から、アプリの公式の的のID。三つ目の的の候補は、三角の配置にする。
const FACE_IDS: Record<string, string> = {
  "Outdoor 122cm": "a1000000-0000-0000-0000-000000000001",
  "Outdoor 80cm": "a1000000-0000-0000-0000-000000000002",
  "Outdoor 80cm 6-ring": "a1000000-0000-0000-0000-000000000003",
  "Indoor 60cm": "a1000000-0000-0000-0000-000000000004",
  "Indoor 60cm 3-spot": "a1000000-0000-0000-0000-000000000005",
  "Indoor 40cm": "a1000000-0000-0000-0000-000000000007",
  "Indoor 40cm 3-spot": "a1000000-0000-0000-0000-000000000008",
  "Indoor 60cm Compound": "b1000000-0000-0000-0000-000000000001",
  "Indoor 40cm Compound": "b1000000-0000-0000-0000-000000000002",
  "Indoor 60cm 3-spot Compound": "b1000000-0000-0000-0000-000000000003",
  "Indoor 40cm 3-spot Compound": "b1000000-0000-0000-0000-000000000005",
  "Field 80cm": "a1000000-0000-0000-0000-000000000010",
  "Field 60cm": "a1000000-0000-0000-0000-000000000011",
  "Field 40cm": "a1000000-0000-0000-0000-000000000012",
  "Field 20cm Vertical 3-spot": "a1000000-0000-0000-0000-000000000013",
};

type Arrow = { endNumber: number; shotNumber: number; scoreStr: string };

// 日付(年、月、日)が実在すればYYYY-MM-DD、でなければnull。
function dateText(date: SheetRead["date"]): string | null {
  if (!date) return null;
  const [year, month, day] = date;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900 ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed.toISOString().slice(0, 10);
}

// 行(区画 × 12 + 行の番号)の範囲にある矢。
function arrowsIn(
  read: SheetRead,
  block: number,
  firstRow: number,
  lastRow: number,
): Arrow[] {
  const arrows: Arrow[] = [];
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const label =
        LABELS[read.arrows[(block * ROWS + row) * COLUMNS + column]];
      if (
        label &&
        read.arrows[(block * ROWS + row) * COLUMNS + column] !== BLANK
      ) {
        arrows.push({
          endNumber: row - firstRow + 1,
          shotNumber: column + 1,
          scoreStr: label,
        });
      }
    }
  }
  return arrows;
}

// 写真の読みから、ラウンドの内容を作る。矢が1本も読めなければnull。
// 構造(総エンド数と射数/エンド)は、読んだ矢の占める行と列から決める。総エンド数は矢のある最後の行の番号、射数/エンドは4列目以降に矢があれば6、なければ3である。フィールドは、矢のある行ごとに、1エンドの距離にする(距離(m)は決めない)。
export function sheetRoundOf(
  read: SheetRead,
  today: string,
): SheetRoundInput | null {
  const distances: SheetRoundInput["distances"] = [];
  for (const unit of read.units) {
    const targetFaceId = FACE_IDS[unit.face];
    const field = read.format === "field";
    const block = field ? Math.floor(unit.index / ROWS) : unit.index;
    const [first, last] = field
      ? [unit.index % ROWS, unit.index % ROWS]
      : [0, ROWS - 1];
    const arrows = arrowsIn(read, block, first, last);
    if (arrows.length === 0) continue;
    distances.push({
      distance: field ? null : unit.distance,
      targetFaceId,
      totalEnds: Math.max(...arrows.map((a) => a.endNumber)),
      arrowsPerEnd: arrows.some((a) => a.shotNumber > SHORT_COLUMNS)
        ? COLUMNS
        : SHORT_COLUMNS,
      arrows,
    });
  }
  if (distances.length === 0) return null;
  return {
    roundDate: dateText(read.date) ?? today,
    format: read.format,
    bowType: read.bow,
    distances,
  };
}
