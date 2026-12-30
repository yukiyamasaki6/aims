import { describe, expect, it } from "vitest";
import { type SheetRead, sheetRoundOf } from "./sheet-round";

const BLANK = 12;
const CLASS = { X: 0, "10": 1, "9": 2, "7": 4 } as const;

// 144枠(2区画×12行×6列)を、矢なしで埋め、指定した枠だけ点数にする。
function arrowsWith(
  filled: {
    block: number;
    row: number;
    col: number;
    label: keyof typeof CLASS;
  }[],
) {
  const classes = new Array<number>(144).fill(BLANK);
  for (const { block, row, col, label } of filled) {
    classes[(block * 12 + row) * 6 + col] = CLASS[label];
  }
  return classes;
}

function read(overrides: Partial<SheetRead> = {}): SheetRead {
  return {
    arrows: arrowsWith([{ block: 0, row: 0, col: 0, label: "9" }]),
    format: "outdoor",
    bow: "recurve",
    units: [{ index: 0, distance: 70, face: "Outdoor 122cm" }],
    date: null,
    ...overrides,
  };
}

describe("sheetRoundOf", () => {
  it("矢が1本も読めなければ、ラウンドにしない", () => {
    // Given
    const input = read({ arrows: arrowsWith([]), units: [] });

    // When
    const round = sheetRoundOf(input, "2026-12-10");

    // Then
    expect(round).toBeNull();
  });

  it("矢のある区画ごとに距離を作り、読んだ距離(m)と的を入れる", () => {
    // Given
    const input = read({
      arrows: arrowsWith([
        { block: 1, row: 0, col: 0, label: "9" },
        { block: 0, row: 0, col: 0, label: "10" },
      ]),
      units: [
        { index: 0, distance: 70, face: "Outdoor 122cm" },
        { index: 1, distance: 50, face: "Outdoor 80cm" },
      ],
    });

    // When
    const round = sheetRoundOf(input, "2026-12-10");

    // Then
    expect(round?.distances).toMatchObject([
      { distance: 70, targetFaceId: "a1000000-0000-0000-0000-000000000001" },
      { distance: 50, targetFaceId: "a1000000-0000-0000-0000-000000000002" },
    ]);
  });

  it("総エンド数は、矢のある最後の行の番号にする", () => {
    // Given
    const input = read({
      arrows: arrowsWith([
        { block: 0, row: 0, col: 0, label: "10" },
        { block: 0, row: 5, col: 1, label: "X" },
      ]),
    });

    // When
    const round = sheetRoundOf(input, "2026-12-10");

    // Then
    expect(round?.distances[0].totalEnds).toBe(6);
  });

  it("射数/エンドは、4列目以降に矢があれば6、なければ3にする", () => {
    // Given
    const three = read({
      arrows: arrowsWith([{ block: 0, row: 0, col: 2, label: "7" }]),
    });
    const six = read({
      arrows: arrowsWith([{ block: 0, row: 1, col: 3, label: "7" }]),
    });

    // When
    const a = sheetRoundOf(three, "2026-12-10");
    const b = sheetRoundOf(six, "2026-12-10");

    // Then
    expect(a?.distances[0].arrowsPerEnd).toBe(3);
    expect(b?.distances[0].arrowsPerEnd).toBe(6);
  });

  it("矢のクラスを、X・10〜1・Mの文字列にして、マスの番号は1から数える", () => {
    // Given
    const input = read({
      arrows: arrowsWith([{ block: 0, row: 1, col: 2, label: "X" }]),
    });

    // When
    const round = sheetRoundOf(input, "2026-12-10");

    // Then
    expect(round?.distances[0].arrows).toEqual([
      { endNumber: 2, shotNumber: 3, scoreStr: "X" },
    ]);
  });

  it("種別と弓種を、ラウンドに入れる", () => {
    // Given
    const input = read({
      format: "indoor",
      bow: "compound",
      units: [{ index: 0, distance: 18, face: "Indoor 60cm Compound" }],
    });

    // When
    const round = sheetRoundOf(input, "2026-12-10");

    // Then
    expect(round).toMatchObject({ format: "indoor", bowType: "compound" });
    expect(round?.distances[0].targetFaceId).toBe(
      "b1000000-0000-0000-0000-000000000001",
    );
  });

  it("フィールドは、矢のある行ごとに、1エンドの距離を作り、距離(m)は決めない", () => {
    // Given
    const input = read({
      format: "field",
      arrows: arrowsWith([
        { block: 0, row: 0, col: 0, label: "9" },
        { block: 0, row: 2, col: 1, label: "10" },
      ]),
      units: [
        { index: 0, distance: 40, face: "Field 60cm" },
        { index: 2, distance: 30, face: "Field 40cm" },
      ],
    });

    // When
    const round = sheetRoundOf(input, "2026-12-10");

    // Then
    expect(round?.distances).toMatchObject([
      {
        distance: null,
        totalEnds: 1,
        arrowsPerEnd: 3,
        arrows: [{ endNumber: 1, shotNumber: 1, scoreStr: "9" }],
      },
      {
        distance: null,
        totalEnds: 1,
        arrowsPerEnd: 3,
        arrows: [{ endNumber: 1, shotNumber: 2, scoreStr: "10" }],
      },
    ]);
  });

  describe("実施日", () => {
    it("読めた日付が実在する日付なら、実施日にする", () => {
      // Given
      const input = read({ date: [2026, 11, 3] });

      // When
      const round = sheetRoundOf(input, "2026-12-10");

      // Then
      expect(round?.roundDate).toBe("2026-11-03");
    });

    it.each([
      ["月が範囲外", [2026, 13, 3]],
      ["存在しない日", [2026, 2, 30]],
      ["読めない", null],
    ] as const)("%sなら、開始した日にする", (_label, date) => {
      // Given
      const input = read({ date: date as SheetRead["date"] });

      // When
      const round = sheetRoundOf(input, "2026-12-10");

      // Then
      expect(round?.roundDate).toBe("2026-12-10");
    });
  });
});
