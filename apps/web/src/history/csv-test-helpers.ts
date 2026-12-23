// 出力されたCSVを、出力の実装を使わずに読み戻す補助。UTF-8のRFC 4180形式を、各列の文字列として読む。

// CSVの列の見出し名(左から)。列の位置はこの並びの0始まりの番号である。
export const CSV_COLUMN_NAMES = [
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
] as const;

export type CsvColumn = (typeof CSV_COLUMN_NAMES)[number];

const positionOf = (column: CsvColumn) => CSV_COLUMN_NAMES.indexOf(column);

// 引用した値(二重引用符は2つ重ねる)か、区切り・引用符・改行を含まない値と、続く区切り(カンマ、CRLF、末尾)。
const FIELD = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/y;

// 先頭のBOMは読み飛ばす。引用されていない引用符と改行(CRLFでない行末を含む)は、例外にする。
export function parseCsv(text: string): string[][] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let position = 0;
  while (position < body.length || record.length > 0) {
    FIELD.lastIndex = position;
    const match = FIELD.exec(body);
    if (!match) throw new Error(`invalid CSV at ${position}`);
    const [, quoted, plain, separator] = match;
    record.push(quoted?.replaceAll('""', '"') ?? plain);
    position = FIELD.lastIndex;
    if (separator !== ",") {
      records.push(record);
      record = [];
    }
  }
  return records;
}

// 列名の行を除いた行。
export function csvRows(text: string): string[][] {
  return parseCsv(text).slice(1);
}

// 指定した列の値を、行の順に返す。
export function csvColumn(text: string, column: CsvColumn): string[] {
  return csvRows(text).map((row) => row[positionOf(column)]);
}

// 指定した列だけを、行の順に返す。
export function csvColumns(
  text: string,
  ...columns: readonly CsvColumn[]
): string[][] {
  return csvRows(text).map((row) =>
    columns.map((column) => row[positionOf(column)]),
  );
}

// 保存するファイル(Blob)の中身を、バイト列で読む。jsdomのBlobはFileReaderで読む。
export function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

// ファイルの中身を、UTF-8の文字列で読む。先頭のBOMは復号で取り除かれる。
export async function textOf(blob: Blob): Promise<string> {
  return new TextDecoder().decode(await bytesOf(blob));
}
