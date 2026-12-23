// CSVの組立て。出力の関数(rounds_export)が返す項目を、29列の行にする(列の名前・意味・順、空欄の規則、ラウンド名の符号化は固定)。
// 1行は、矢1本か、矢の行を持たない記録1件(矢の無い距離、小計入力の距離、距離の無いラウンド、近射)を表す。
import type { Tables } from "@/database-types";
import {
  type CategoryOption,
  type DistanceMode,
  distanceArrows,
  distanceSubtotal,
  type RoundMode,
  scoreKeysFor,
  type TargetFaceOption,
  type WeatherOption,
  type WindOption,
} from "@/rounds";

type RoundExportShot = {
  endNumber: Tables<"shots">["end_number"];
  shotNumber: Tables<"shots">["shot_number"];
  scoreStr: Tables<"shots">["score_str"];
  scoreInt: Tables<"shots">["score_int"];
  shooterNumber: Tables<"shots">["shooter_number"];
  // 同じ番号の所有者の、出力するときの名前。番号を持つ所有者がいない、名前を決めていないときはnull。
  shooterName: Tables<"users">["name"];
};

// `number`は、ラウンドの有効な全距離の中の射つ順の番号。`shots`は有効な矢で、エンドとマス番号の順である。`total`は小計入力の距離の小計(未入力はnull)。
type RoundExportDistance = {
  number: number;
  isMarked: Tables<"distances">["is_marked"];
  distance: Tables<"distances">["distance"];
  arrowsPerEnd: Tables<"distances">["arrows_per_end"];
  totalEnds: Tables<"distances">["total_ends"];
  targetFaceId: Tables<"distances">["target_face_id"];
  mode: DistanceMode;
  total: Tables<"distances">["total"];
  shots: RoundExportShot[];
};

// 出力の1項目。`distances`は射つ順である。`arrowCount`は近射の射数で、近射でなければnull。
export type RoundExportItem = {
  name: Tables<"rounds">["name"];
  roundDate: Tables<"rounds">["date"];
  format: Tables<"rounds">["format"];
  bowType: Tables<"rounds">["bow_type"];
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  mode: RoundMode;
  arrowCount: Tables<"rounds">["arrow_count"];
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
  "round_mode",
  "format",
  "bow_type",
  "category",
  "weather",
  "wind",
  "round_total",
  "round_arrows",
  "distance_number",
  "is_marked",
  "distance",
  "size",
  "placement",
  "rings",
  "arrows_per_end",
  "total_ends",
  "distance_mode",
  "distance_total",
  "distance_arrows",
  "end_number",
  "end_total",
  "shot_number",
  "score_str",
  "score_int",
  "shooter_number",
  "shooter_name",
];

// 距離の列(12〜22列目)と、矢の列(23〜29列目)の数。
const DISTANCE_COLUMN_COUNT = 11;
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

// 距離の小計(画面の小計と同じ式)。
function distanceTotalOf(distance: RoundExportDistance): number {
  return distanceSubtotal(
    distance.total,
    distance.shots.map((shot) => shot.scoreInt),
  );
}

// 距離で射った本数(詳細の平均点の分母と同じ値)。
function distanceArrowsOf(distance: RoundExportDistance): number {
  return distanceArrows({
    mode: distance.mode,
    total: distance.total,
    totalEnds: distance.totalEnds,
    arrowsPerEnd: distance.arrowsPerEnd,
    shotCount: distance.shots.length,
  });
}

function sumOf(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

// ラウンドの列。近射の合計点は、画面が表示しないので空欄にし、射った本数は射数にする。ほかのラウンドの合計点と射った本数は距離の値の和で、距離が無ければ0である。
function roundCellsOf(item: RoundExportItem, roundNumber: number): CsvCell[] {
  const blankBale = item.mode === "blank_bale";
  return [
    roundNumber,
    item.roundDate,
    item.name,
    item.mode,
    item.format,
    item.bowType,
    item.category,
    item.weather,
    item.wind,
    blankBale ? "" : sumOf(item.distances.map(distanceTotalOf)),
    blankBale ? item.arrowCount : sumOf(item.distances.map(distanceArrowsOf)),
  ];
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
    distance.mode,
    distanceTotalOf(distance),
    distanceArrowsOf(distance),
  ];
}

// 矢1本を1行にする。矢が無い距離(小計入力の距離を含む)は、矢の列を空欄にした1行にする。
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
  const roundCells = roundCellsOf(item, roundNumber);
  // 距離の無いラウンド(近射を含む)は、距離と矢の列を空欄にした1行にする。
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

// 受け取ったラウンドを、1回分ごとのCSVの断片にする。round_numberは、回をまたいで受け取った順に1から振る。
export function createCsvFile(faces: readonly TargetFaceOption[]) {
  const targetFaces = new Map(faces.map((face) => [face.id, face]));
  let roundNumber = 0;
  const parts: string[] = [];
  return {
    append(items: readonly RoundExportItem[]): void {
      let text = "";
      for (const item of items) {
        roundNumber += 1;
        text += roundExportItemCsvOf({ item, roundNumber, targetFaces });
      }
      parts.push(text);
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
