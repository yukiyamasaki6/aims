import type { Tables } from "@/types/supabase";
import type { HistoryUnit } from "./history-view-state";
import { scoreKeysFor } from "./scorecard-scoring";
import type { TargetFaceOption } from "./target-face";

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
export type RoundExportDistance = {
  number: number;
  isMarked: Tables<"distances">["is_marked"];
  distance: Tables<"distances">["distance"];
  arrowsPerEnd: Tables<"distances">["arrows_per_end"];
  totalEnds: Tables<"distances">["total_ends"];
  targetFaceId: Tables<"distances">["target_face_id"];
  shots: RoundExportShot[];
};

// 出力の1項目。`distances`は射つ順で、距離単位では該当の距離だけを持つ。
export type RoundExportItem = {
  roundId: string;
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
    endTotals.get(shot.endNumber) ?? 0,
    shot.shotNumber,
    shot.scoreStr,
    shot.scoreInt,
    shot.shooterNumber,
    shot.shooterName,
  ]);
}

// BOMを付けた、列名の行。
export function roundExportHeaderOf(): string {
  return `${String.fromCharCode(0xfeff)}${csvLineOf(COLUMN_NAMES)}`;
}

// 1項目の行。各行はCRLFで終わる。
export function roundExportItemCsvOf(input: {
  item: RoundExportItem;
  unit: HistoryUnit;
  roundNumber: number;
  targetFaces: ReadonlyMap<string, TargetFaceOption>;
}): string {
  const { item, unit, roundNumber, targetFaces } = input;
  const roundCells: CsvCell[] = [
    roundNumber,
    item.roundDate,
    item.name,
    item.format,
    item.bowType,
    unit === "distance"
      ? ""
      : totalOf(item.distances.flatMap((distance) => distance.shots)),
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
