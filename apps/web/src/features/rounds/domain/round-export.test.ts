import { describe, expect, it } from "vitest";
import type { HistoryUnit } from "./history-view-state";
import {
  type RoundExportItem,
  roundExportHeaderOf,
  roundExportItemCsvOf,
} from "./round-export";
import {
  CSV_COLUMN_NAMES,
  type CsvColumn,
  parseCsv,
} from "./round-export-csv-test-helpers";
import {
  exportDistance,
  exportEnd,
  exportItem,
  exportShot,
  fieldExportDistance,
  indoorExportDistance,
} from "./round-export-test-helpers";
import {
  type SeedTargetFaceKey,
  seedTargetFace,
  seedTargetFaces,
} from "./target-face-test-helpers";

const FACE_122 = seedTargetFace("A1");
const FACE_80 = seedTargetFace("A2");

type Faces = ReturnType<typeof seedTargetFaces>;

// 既定はラウンド単位で、番号は1、的はシードの全ての的。
function rowsTextOf(
  item: RoundExportItem,
  options: { unit?: HistoryUnit; roundNumber?: number; faces?: Faces } = {},
) {
  const faces = options.faces ?? seedTargetFaces();
  return roundExportItemCsvOf({
    item,
    unit: options.unit ?? "round",
    roundNumber: options.roundNumber ?? 1,
    targetFaces: new Map(faces.map((face) => [face.id, face])),
  });
}

function rowsOf(...args: Parameters<typeof rowsTextOf>): string[][] {
  return parseCsv(rowsTextOf(...args));
}

function columnsOf(rows: string[][], ...columns: CsvColumn[]): string[][] {
  return rows.map((row) =>
    columns.map((column) => row[CSV_COLUMN_NAMES.indexOf(column)]),
  );
}

describe("roundExportHeaderOf", () => {
  it("見出しは、22列の名前を決まった順に固定の文字列で1行にし、CRLFで終える", () => {
    // Given

    // When
    const header = roundExportHeaderOf();

    // Then
    // 先頭のBOMは、applicationのテストがファイルのバイト列で確かめる。
    expect(header.replace(/^\uFEFF/, "")).toBe(
      "round_number,date,name,format,bow_type,round_total,distance_number,is_marked,distance,size,placement,rings,arrows_per_end,total_ends,distance_total,end_number,end_total,shot_number,score_str,score_int,shooter_number,shooter_name\r\n",
    );
  });
});

describe("roundExportItemCsvOf", () => {
  describe("列と値", () => {
    it("矢1本を1行にし、22列に保存値を決まった順に並べて、属性を反復し、射手の番号と名前は矢ごとの値を出し、番号を詰めず、内部IDを出さない", () => {
      // Given
      const item = exportItem("round-id-1", {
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
      const text = rowsTextOf(item, { roundNumber: 3 });

      // Then
      const common = ["3", "2026-11-20", "練習", "outdoor", "recurve", "19"];
      const bands = "X-10-9-8-7-6-5-4-3-2-1";
      const first = [
        ...["1", "true", "70", "122", "single", bands, "6", "6", "19"],
      ];
      const second = [
        ...["2", "true", "50", "80", "single", bands, "6", "6", "0"],
      ];
      expect(parseCsv(text)).toEqual([
        [...common, ...first, "1", "19", "2", "X", "10", "3", "佐藤"],
        [...common, ...first, "1", "19", "5", "9", "9", "2", ""],
        [...common, ...second, "6", "0", "1", "M", "0", "1", ""],
      ]);
      expect(text.endsWith("\r\n")).toBe(true);
      expect(text.split("\r\n")).toHaveLength(4);
      expect(text.split("\r\n").join("")).not.toMatch(/[\r\n]/);
      for (const internal of ["round-id-1", FACE_122.id, FACE_80.id]) {
        expect(text).not.toContain(internal);
      }
    });

    it("round_total、distance_total、end_totalは、同じ項目の矢の点数の和を反復し、end_totalは距離とエンドごとの和にする", () => {
      // Given
      const item = exportItem("round-1", {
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
      const rows = rowsOf(item);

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

    it("X・10・Mを区別し、Mだけのエンドのend_totalは0にして、記録のないエンドの行を作らない", () => {
      // Given
      const item = exportItem("round-1", {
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
      const rows = rowsOf(item);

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
    ])("%s1行を残す", (_, distances, expected) => {
      // Given
      const item = exportItem("round-1", { distances });

      // When
      const rows = rowsOf(item);

      // Then
      expect(rows).toEqual([
        ["1", "2026-11-20", "午前練習", "outdoor", "recurve", ...expected],
      ]);
    });

    it("距離単位はround_totalを空欄にし、distance_numberは項目の値を出して、distance_totalをその距離の矢の和にする", () => {
      // Given
      const item = exportItem("round-1", {
        distances: [
          exportDistance(2, { distance: 50, shots: exportEnd(1, ["10", "9"]) }),
        ],
      });

      // When
      const rows = rowsOf(item, { unit: "distance" });

      // Then
      expect(
        columnsOf(rows, "round_total", "distance_number", "distance_total"),
      ).toEqual([
        ["", "2", "19"],
        ["", "2", "19"],
      ]);
    });

    it("is_markedは全ての種別で保存値を出し、未定の距離は空欄にする", () => {
      // Given
      const items = [
        exportItem("round-field", {
          format: "field",
          distances: [
            fieldExportDistance(1),
            fieldExportDistance(2, { distance: null, isMarked: false }),
          ],
        }),
        exportItem("round-outdoor", { distances: [exportDistance(1)] }),
        exportItem("round-indoor", {
          format: "indoor",
          distances: [indoorExportDistance(1)],
        }),
      ];

      // When
      const rows = items.flatMap((item) => rowsOf(item));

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
      ["縦の三つ目の的", "A6", "60", "vertical", "10-9-8-7-6"],
    ])(
      "%sは、sizeとplacementの保存値と、中心側からMを除いて一度ずつ並べたringsを出す",
      (_, key, size, placement, rings) => {
        // Given
        const face = seedTargetFace(key);
        const distance =
          face.format === "indoor" ? indoorExportDistance : exportDistance;
        const item = exportItem("round-1", {
          format: face.format,
          distances: [distance(1, { targetFaceId: face.id })],
        });

        // When
        const rows = rowsOf(item);

        // Then
        expect(columnsOf(rows, "size", "placement", "rings")).toEqual([
          [size, placement, rings],
        ]);
      },
    );
  });

  describe("射手の名前", () => {
    it.each(["佐藤,花子", '佐藤"花子"', "佐藤\n花子", "佐藤\r\n花子"])(
      "区切り、引用符、改行を含む名前「%s」は、原文のまま読み戻せる",
      (shooterName) => {
        // Given
        const item = exportItem("round-1", {
          distances: [
            exportDistance(1, {
              shots: [exportShot(1, 1, "X", { shooterNumber: 1, shooterName })],
            }),
          ],
        });

        // When
        const rows = rowsOf(item);

        // Then
        expect(rows).toHaveLength(1);
        expect(columnsOf(rows, "shooter_number", "shooter_name")).toEqual([
          ["1", shooterName],
        ]);
      },
    );
  });

  describe("ラウンド名", () => {
    // 期待する列の書き方。区切り、引用符、改行を含む値だけを引用する。
    it.each([
      ["大会,午後", '"大会,午後"'],
      ['大会"午後"', '"大会""午後"""'],
      ["大会\n午後", '"大会\n午後"'],
      ["大会\r午後", '"大会\r午後"'],
      ["大会\r\n午後", '"大会\r\n午後"'],
      ["=1+1", "=1+1"],
      ["+1", "+1"],
      ["-1", "-1"],
      ["@a", "@a"],
      ["  午前練習  ", "  午前練習  "],
      ["", ""],
    ])("名前「%s」は、原文のまま読み戻せる形で出す", (name, written) => {
      // Given
      const item = exportItem("round-1", { name });

      // When
      const text = rowsTextOf(item);

      // Then
      expect(text).toContain(`1,2026-11-20,${written},outdoor`);
      expect(columnsOf(parseCsv(text), "name").flat()).toEqual([name]);
    });
  });
});
