import { describe, expect, it } from "vitest";
import {
  type SeedTargetFaceKey,
  seedTargetFace,
  seedTargetFaces,
} from "@/rounds/rules/target-face-test-helpers";
import { createCsvFile, type RoundExportItem } from "./csv";
import {
  exportDistance,
  exportEnd,
  exportItem,
  exportShot,
  fieldExportDistance,
  indoorExportDistance,
} from "./csv-item-test-helpers";
import {
  bytesOf,
  CSV_COLUMN_NAMES,
  type CsvColumn,
  csvColumns,
  csvRows,
  textOf,
} from "./csv-test-helpers";

const FACE_122 = seedTargetFace("A1");
const FACE_80 = seedTargetFace("A2");

// シードの全ての的で、ラウンドを1回分ずつ受け取ったファイル。
function fileOf(...appends: RoundExportItem[][]): Blob {
  const csv = createCsvFile(seedTargetFaces());
  for (const items of appends) csv.append(items);
  const file = csv.toFile();
  if (file === null) throw new Error("ファイルが無い");
  return file;
}

// 1つのラウンドの、見出しを除いた行。
async function rowsOf(item: RoundExportItem): Promise<string[][]> {
  return csvRows(await textOf(fileOf([item])));
}

function columnsOf(rows: string[][], ...columns: CsvColumn[]): string[][] {
  return rows.map((row) =>
    columns.map((column) => row[CSV_COLUMN_NAMES.indexOf(column)]),
  );
}

describe("createCsvFile", () => {
  describe("ファイル", () => {
    it("BOM付きの見出し1行に、回をまたいで受け取った順の行をつなぎ、round_numberを受け取った順に1から振る", async () => {
      // Given
      const named = (name: string) => exportItem({ name });

      // When
      const file = fileOf([named("a"), named("b")], [named("a")]);

      // Then
      expect([...(await bytesOf(file)).slice(0, 3)]).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
      expect(file.type).toBe("text/csv;charset=utf-8");
      const text = await textOf(file);
      expect(text.split("\r\n")[0]).toBe(
        "round_number,date,name,format,bow_type,round_total,distance_number,is_marked,distance,size,placement,rings,arrows_per_end,total_ends,distance_total,end_number,end_total,shot_number,score_str,score_int,shooter_number,shooter_name",
      );
      expect(csvColumns(text, "round_number", "name")).toEqual([
        ["1", "a"],
        ["2", "b"],
        ["3", "a"],
      ]);
    });
  });

  describe("列と値", () => {
    it("矢1本を1行にし、22列に保存値を決まった順に並べて、属性を反復し、射手の番号と名前は矢ごとの値を出し、番号を詰めず、内部IDを出さない", async () => {
      // Given
      const item = exportItem({
        name: "練習",
        distances: [
          exportDistance(1, {
            targetFaceId: FACE_122.id,
            shots: [
              exportShot(1, 2, "X", { shooterNumber: 3, shooterName: "佐藤" }),
              exportShot(1, 5, "9", { shooterNumber: 2, shooterName: null }),
            ],
          }),
          exportDistance(2, {
            distance: 50,
            targetFaceId: FACE_80.id,
            shots: exportEnd(6, ["M"]),
          }),
        ],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      const common = ["1", "2026-11-20", "練習", "outdoor", "recurve", "19"];
      const bands = "X-10-9-8-7-6-5-4-3-2-1";
      const first = [
        ...["1", "true", "70", "122", "single", bands, "6", "6", "19"],
      ];
      const second = [
        ...["2", "true", "50", "80", "single", bands, "6", "6", "0"],
      ];
      expect(rows).toEqual([
        [...common, ...first, "1", "19", "2", "X", "10", "3", "佐藤"],
        [...common, ...first, "1", "19", "5", "9", "9", "2", ""],
        [...common, ...second, "6", "0", "1", "M", "0", "1", ""],
      ]);
    });

    it("round_total、distance_total、end_totalは、同じ項目の矢の点数の和を反復し、end_totalは距離とエンドごとの和にする", async () => {
      // Given
      const item = exportItem({
        distances: [
          exportDistance(1, {
            shots: [
              ...exportEnd(1, ["X", "10", "9", "9", "8", "8"]),
              ...exportEnd(2, ["10", "9", "9", "9", "9"]),
            ],
          }),
          exportDistance(2, {
            distance: 50,
            shots: [
              ...exportEnd(1, ["9", "8", "8", "8", "7", "7"]),
              ...exportEnd(2, ["9", "9", "8", "7"]),
            ],
          }),
        ],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      const repeated = (count: number, values: string[]) =>
        Array.from({ length: count }, () => values);
      expect(
        columnsOf(
          rows,
          "distance_number",
          "end_number",
          "round_total",
          "distance_total",
          "end_total",
        ),
      ).toEqual([
        ...repeated(6, ["1", "1", "180", "100", "54"]),
        ...repeated(5, ["1", "2", "180", "100", "46"]),
        ...repeated(6, ["2", "1", "180", "80", "47"]),
        ...repeated(4, ["2", "2", "180", "80", "33"]),
      ]);
    });

    it("X・10・Mを区別し、Mだけのエンドのend_totalは0にして、記録のないエンドの行を作らない", async () => {
      // Given
      const item = exportItem({
        distances: [
          exportDistance(1, {
            shots: [
              ...exportEnd(1, ["X", "9", "M"]),
              ...exportEnd(2, ["10"]),
              ...exportEnd(3, ["M"]),
              ...exportEnd(5, ["8"]),
            ],
          }),
        ],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(
        columnsOf(rows, "end_number", "end_total", "score_str", "score_int"),
      ).toEqual([
        ["1", "19", "X", "10"],
        ["1", "19", "9", "9"],
        ["1", "19", "M", "0"],
        ["2", "10", "10", "10"],
        ["3", "0", "M", "0"],
        ["5", "8", "8", "8"],
      ]);
    });
  });

  describe("矢や距離がない項目", () => {
    it.each([
      [
        "矢のない距離は、end_numberからshooter_nameまでを空欄にしてdistance_totalが0の",
        [exportDistance(1, { distance: 50, targetFaceId: FACE_80.id })],
        [
          "0",
          "1",
          "true",
          "50",
          "80",
          "single",
          "X-10-9-8-7-6-5-4-3-2-1",
          "6",
          "6",
          "0",
          ...Array<string>(7).fill(""),
        ],
      ],
      [
        "距離のないラウンドは、distance_numberからshooter_nameまでを空欄にしてround_totalが0の",
        [],
        ["0", ...Array<string>(16).fill("")],
      ],
    ])("%s1行を残す", async (_, distances, expected) => {
      // Given
      const item = exportItem({ distances });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(rows).toEqual([
        ["1", "2026-11-20", "午前練習", "outdoor", "recurve", ...expected],
      ]);
    });

    it("is_markedは全ての種別で保存値を出し、未定の距離は空欄にする", async () => {
      // Given
      const items = [
        exportItem({
          format: "field",
          distances: [
            fieldExportDistance(1),
            fieldExportDistance(2, { distance: null, isMarked: false }),
          ],
        }),
        exportItem({ distances: [exportDistance(1)] }),
        exportItem({
          format: "indoor",
          distances: [indoorExportDistance(1)],
        }),
      ];

      // When
      const rows = (await Promise.all(items.map(rowsOf))).flat();

      // Then
      expect(columnsOf(rows, "is_marked", "distance")).toEqual([
        ["true", "50"],
        ["false", ""],
        ["true", "70"],
        ["true", "18"],
      ]);
    });
  });

  describe("的", () => {
    it.each<[string, SeedTargetFaceKey, string, string, string]>([
      ["X付き10点的", "A1", "122", "single", "X-10-9-8-7-6-5-4-3-2-1"],
      ["X無し10点的", "A4", "60", "single", "10-9-8-7-6-5-4-3-2-1"],
      ["6点的", "A3", "80", "single", "X-10-9-8-7-6-5"],
      ["三角の三つ目の的", "A5", "60", "triangle", "10-9-8-7-6"],
    ])(
      "%sは、sizeとplacementの保存値と、中心側からMを除いて一度ずつ並べたringsを出す",
      async (_, key, size, placement, rings) => {
        // Given
        const face = seedTargetFace(key);
        const distance =
          face.format === "indoor" ? indoorExportDistance : exportDistance;
        const item = exportItem({
          format: face.format,
          distances: [distance(1, { targetFaceId: face.id })],
        });

        // When
        const rows = await rowsOf(item);

        // Then
        expect(columnsOf(rows, "size", "placement", "rings")).toEqual([
          [size, placement, rings],
        ]);
      },
    );
  });

  describe("ラウンド名", () => {
    // 引用が要る値と、数式として解釈されうる値。
    it.each([
      ["大会,午後", '"大会,午後"'],
      ['大会"午後"', '"大会""午後"""'],
      ["大会\n午後", '"大会\n午後"'],
      ["大会\r午後", '"大会\r午後"'],
      ["大会\r\n午後", '"大会\r\n午後"'],
      ["=1+1", "=1+1"],
    ])(
      "名前「%s」は、区切り・引用符・改行を含むときだけ引用し、原文のまま読み戻せる形で出す",
      async (name, written) => {
        // Given
        const item = exportItem({ name });

        // When
        const text = await textOf(fileOf([item]));

        // Then
        expect(text).toContain(`1,2026-11-20,${written},outdoor`);
        expect(csvColumns(text, "name").flat()).toEqual([name]);
      },
    );
  });
});
