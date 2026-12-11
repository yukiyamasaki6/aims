// CSVの組立て。出力の関数(rounds_export)が返す項目を、22列の行にする(列の名前・意味・順、空欄の規則、ラウンド名の符号化は固定)。
import type { Tables } from "@/database-types";
import { scoreKeysFor, type TargetFaceOption } from "@/rounds";

type RoundExportShot = {
  endNumber: Tables<"shots">["end_number"];
  shotNumber: Tables<"shots">["shot_number"];
  scoreStr: Tables<"shots">["score_str"];
  scoreInt: Tables<"shots">["score_int"];
  shooterNumber: Tables<"shots">["shooter_number"];
  // 同じ番号の所有者の、出力するときの名前。番号を持つ所有者がいない、名前を決めていないときはnull。
  shooterName: Tables<"users">["name"];
};

// `number`は、ラウンドの有効な全距離の中の射つ順の番号。`shots`は有効な矢で、エンドとマス番号の順である。
type RoundExportDistance = {
  number: number;
  isMarked: Tables<"distances">["is_marked"];
  distance: Tables<"distances">["distance"];
  arrowsPerEnd: Tables<"distances">["arrows_per_end"];
  totalEnds: Tables<"distances">["total_ends"];
  targetFaceId: Tables<"distances">["target_face_id"];
  shots: RoundExportShot[];
};

// 出力の1項目。`distances`は射つ順である。
export type RoundExportItem = {
  name: Tables<"rounds">["name"];
  roundDate: Tables<"rounds">["date"];
  format: Tables<"rounds">["format"];
  bowType: Tables<"rounds">["bow_type"];
  distances: RoundExportDistance[];
};

// 出力の1回分。`ids`は、初回は対象の全項目のID(画面の順)で、続きは空である。
export type RoundExportPage = {
  ids: string[];
  items: RoundExportItem[];
};

type CsvCell = string | number | boolean | null;

// 列の名前を左から順に持つ。行の値はこの順に並べる。
const COLUMN_NAMES = [
  "round_number",
  "date",
  "name",
  "format",
  "bow_type",
  "round_total",
  "distance_number",
  "is_marked",
  "distance",
  "size",
  "placement",
  "rings",
  "arrows_per_end",
  "total_ends",
  "distance_total",
  "end_number",
  "end_total",
  "shot_number",
  "score_str",
  "score_int",
  "shooter_number",
  "shooter_name",
];

// 距離の列(7〜15列目)と、矢の列(16〜22列目)の数。
const DISTANCE_COLUMN_COUNT = 9;
const SHOT_COLUMN_COUNT = 7;

function emptyCells(count: number): CsvCell[] {
  return Array<string>(count).fill("");
}

function csvLineOf(cells: readonly CsvCell[]): string {
  const line = cells
    .map((cell) => {
      const value = cell === null ? "" : String(cell);
      return /[",\r\n]/.test(value)
        ? `"${value.replaceAll('"', '""')}"`
        : value;
    })
    .join(",");
  return `${line}\r\n`;
}

function totalOf(shots: readonly RoundExportShot[]): number {
  return shots.reduce((sum, shot) => sum + shot.scoreInt, 0);
}

function distanceCellsOf(
  distance: RoundExportDistance,
  face: TargetFaceOption,
): CsvCell[] {
  return [
    distance.number,
    distance.isMarked,
    distance.distance,
    face.size,
    face.placement,
    // ringsは、テンキーのキーの並びから、末尾の固定のMを除く。
    scoreKeysFor(face)
      .slice(0, -1)
      .map((key) => key.scoreStr)
      .join("-"),
    distance.arrowsPerEnd,
    distance.totalEnds,
    totalOf(distance.shots),
  ];
}

// 矢1本を1行にする。矢が無い距離は、矢の列を空欄にした1行にする。
function shotCellRowsOf(shots: readonly RoundExportShot[]): CsvCell[][] {
  if (shots.length === 0) return [emptyCells(SHOT_COLUMN_COUNT)];
  const endTotals = new Map<number, number>();
  for (const shot of shots) {
    endTotals.set(
      shot.endNumber,
      (endTotals.get(shot.endNumber) ?? 0) + shot.scoreInt,
    );
  }
  return shots.map((shot) => [
    shot.endNumber,
    // 直前で全ての矢のエンドを数えたので、エンドの合計はある。
    endTotals.get(shot.endNumber) as number,
    shot.shotNumber,
    shot.scoreStr,
    shot.scoreInt,
    shot.shooterNumber,
    shot.shooterName,
  ]);
}

// BOMを付けた、列名の行。
function roundExportHeaderOf(): string {
  return `${String.fromCharCode(0xfeff)}${csvLineOf(COLUMN_NAMES)}`;
}

// 1項目の行。各行はCRLFで終わる。
function roundExportItemCsvOf(input: {
  item: RoundExportItem;
  roundNumber: number;
  targetFaces: ReadonlyMap<string, TargetFaceOption>;
}): string {
  const { item, roundNumber, targetFaces } = input;
  const roundCells: CsvCell[] = [
    roundNumber,
    item.roundDate,
    item.name,
    item.format,
    item.bowType,
    totalOf(item.distances.flatMap((distance) => distance.shots)),
  ];
  if (item.distances.length === 0) {
    return csvLineOf([
      ...roundCells,
      ...emptyCells(DISTANCE_COLUMN_COUNT + SHOT_COLUMN_COUNT),
    ]);
  }
  const lines: string[] = [];
  for (const distance of item.distances) {
    // 距離の的は、DBの参照の制約で的の一覧にある。
    const face = targetFaces.get(distance.targetFaceId) as TargetFaceOption;
    const cells = [...roundCells, ...distanceCellsOf(distance, face)];
    for (const shotCells of shotCellRowsOf(distance.shots)) {
      lines.push(csvLineOf([...cells, ...shotCells]));
    }
  }
  return lines.join("");
}

// 受け取ったラウンドを、1回分ごとのCSVの断片にする。ラウンドと行は持ち続けない。round_numberは、回をまたいで受け取った順に1から振る。
export function createCsvFile(faces: readonly TargetFaceOption[]) {
  const targetFaces = new Map(faces.map((face) => [face.id, face]));
  let roundNumber = 0;
  const parts: Blob[] = [];
  return {
    append(items: readonly RoundExportItem[]): void {
      let text = "";
      for (const item of items) {
        roundNumber += 1;
        text += roundExportItemCsvOf({ item, roundNumber, targetFaces });
      }
      parts.push(new Blob([text]));
    },
    // BOM付きの見出し1行に、受け取った順の行をつないだ1つのファイル。出すラウンドがなければファイルを作らない(対象0件)。
    toFile(): Blob | null {
      if (roundNumber === 0) return null;
      return new Blob([roundExportHeaderOf(), ...parts], {
        type: "text/csv;charset=utf-8",
      });
    },
  };
}
