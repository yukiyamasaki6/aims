import { describe, expect, it } from "vitest";
import {
  type CardKind,
  type CardWidths,
  type ColumnSelection,
  selectCardColumns,
} from "./card-columns";

// 公開の契約(列の選択)の引数から、カードの内容の型を得る。
type CardContent = Parameters<typeof selectCardColumns>[3];

// 固定の幅は寸法の定数と同じ値、文字の幅(日付・ラウンド名の最小幅・種別・弓種)は、境界を作りやすい値にする。
const widths: CardWidths = {
  gap: 8,
  ownersGap: 8,
  total: 40,
  menu: 20,
  divider: 1,
  roundCell: 38,
  roundSeparator: 6,
  distanceCell: 44,
  tagPadding: 12,
  tagGap: 4,
  date: 70,
  nameMin: 56,
  ownerMin: 57,
  format: 100,
  bow: 100,
};
// 既定の内容は、所有者の名前の幅を取らないホームのカードである。
const home = { withOwners: false };
const full: CardContent = { hasName: true, hasDistances: true, ...home };
// 点数一覧の、所有者の名前があるカードと、ないカード。
const listed: CardContent = {
  hasName: true,
  hasDistances: true,
  withOwners: true,
};
const select = (
  kind: CardKind,
  available: number,
  overrides: Partial<CardWidths> = {},
  content: CardContent = full,
) => selectCardColumns(kind, available, { ...widths, ...overrides }, content);

const pick = (s: ColumnSelection) => ({
  total: s.total,
  date: s.date,
  owners: s.owners,
  cells: s.cells,
  name: s.name,
  format: s.format,
  bow: s.bow,
});
const shown = (
  names: (keyof ColumnSelection)[],
  cells = 0,
): ReturnType<typeof pick> => ({
  total: names.includes("total"),
  date: names.includes("date"),
  owners: names.includes("owners"),
  cells,
  name: names.includes("name"),
  format: names.includes("format"),
  bow: names.includes("bow"),
});

describe("selectCardColumns", () => {
  it("十分な幅では全ての要素を出し、距離一覧のセル数はラウンド単位が4、距離単位が1である", () => {
    // Given
    const available = 10_000;

    // When
    const round = select("round", available);
    const distance = select("distance", available);

    // Then
    expect(pick(round)).toEqual(
      shown(["total", "date", "name", "format", "bow"], 4),
    );
    expect(pick(distance)).toEqual(
      shown(["total", "date", "name", "format", "bow"], 1),
    );
  });

  describe("幅が足りないときは優先順位の低い要素から出なくなる", () => {
    // 必要な幅は、要素の幅と要素の間(8px)の和。ラウンド単位は合計点にメニューの場所(20px)が付く。ラウンド名は日付の下に置くため、日付が入れば幅を足さない。
    it.each([
      // ラウンド単位。合計点、日付、距離一覧、ラウンド名、種別、弓種の順。
      [68, shown(["total"])],
      [145, shown(["total", "name"])],
      [146, shown(["total", "date", "name"])],
      [182, shown(["total", "date", "name", "format"])],
      [237, shown(["total", "date", "name"], 2)],
      [273, shown(["total", "date", "name", "format"], 2)],
      [281, shown(["total", "date", "name"], 3)],
      [325, shown(["total", "date", "name"], 4)],
      [361, shown(["total", "date", "name", "format"], 4)],
      [477, shown(["total", "date", "name", "format", "bow"], 4)],
    ])("ラウンド単位は、幅%spxで%j", (available, expected) => {
      // Given
      const kind = "round";

      // When
      const selection = select(kind, available);

      // Then
      expect(pick(selection)).toEqual(expected);
    });

    it.each([
      // 距離単位。小計、日付、距離、ラウンド名、種別、弓種の順。
      [40, shown(["total"])],
      [93, shown(["total"], 1)],
      [118, shown(["total", "date", "name"])],
      [154, shown(["total", "date", "name", "format"])],
      [171, shown(["total", "date", "name"], 1)],
      [207, shown(["total", "date", "name", "format"], 1)],
      [323, shown(["total", "date", "name", "format", "bow"], 1)],
    ])("距離単位は、幅%spxで%j", (available, expected) => {
      // Given
      const kind = "distance";

      // When
      const selection = select(kind, available);

      // Then
      expect(pick(selection)).toEqual(expected);
    });
  });

  it("入らない要素だけを出さず、より低い入る要素を出す", () => {
    // Given
    // 距離一覧(2セルで237px)は入らず、種別を足した幅(ラウンド名なしで182px)は入る。
    const available = 200;
    const content: CardContent = { ...full, hasName: false };

    // When
    const selection = select("round", available, {}, content);

    // Then
    expect(selection.cells).toBe(0);
    expect(selection.format).toBe(true);
  });

  it("ラウンド名は、最小幅に足りないときは出さない", () => {
    // Given
    const available = 200;

    // When
    const tooNarrowName = select("round", available, { nameMin: 300 });

    // Then
    expect(tooNarrowName.date).toBe(true);
    expect(tooNarrowName.name).toBe(false);
  });

  it("弓種は種別が出ているときだけ出す", () => {
    // Given
    // 種別が入らず(512px)、弓種だけなら入る(10px)幅。
    const available = 400;

    // When
    const selection = select("round", available, { format: 500, bow: 10 });

    // Then
    expect(selection.format).toBe(false);
    expect(selection.bow).toBe(false);
  });

  it.each([
    [325, 4],
    [281, 3],
    [237, 2],
    [236, 0],
  ])(
    "距離一覧のセル数は、幅%spxで入る最大の数(%s)にする",
    (available, cells) => {
      // Given
      const content: CardContent = { ...full, hasName: false };

      // When
      const selection = select("round", available, { format: 1_000 }, content);

      // Then
      expect(selection.cells).toBe(cells);
    },
  );

  it("距離一覧のセル数は、4セルが入る幅を大きく超える幅でも4のままである", () => {
    // Given
    const wide = 325 * 5;

    // When
    const selection = select("round", wide);

    // Then
    expect(selection.cells).toBe(4);
  });

  it("セル数は、ラウンド名・種別・弓種の内容に左右されない", () => {
    // Given
    const available = 325;
    const variants: [Partial<CardWidths>, CardContent][] = [
      [{}, full],
      [{ format: 10, bow: 10 }, full],
      [
        { format: 300, bow: 300 },
        { ...full, hasName: false },
      ],
    ];

    // When
    const cells = variants.map(
      ([overrides, content]) =>
        select("round", available, overrides, content).cells,
    );

    // Then
    expect(cells).toEqual([4, 4, 4]);
  });

  it("ラウンド名が空のときは名前を出さず、他の要素の選択は変わらない", () => {
    // Given
    const available = 10_000;

    // When
    const selection = select(
      "round",
      available,
      {},
      { ...full, hasName: false },
    );

    // Then
    expect(pick(selection)).toEqual(
      shown(["total", "date", "format", "bow"], 4),
    );
  });

  it("距離が0件のときは距離一覧を出さず、他の要素の選択は変わらない", () => {
    // Given
    const available = 10_000;

    // When
    const selection = select(
      "round",
      available,
      {},
      { ...full, hasDistances: false },
    );

    // Then
    expect(pick(selection)).toEqual(
      shown(["total", "date", "name", "format", "bow"], 0),
    );
  });

  it("合計点も入らない幅では何も出さない", () => {
    // Given
    const available = 10;

    // When
    const round = select("round", available);
    const distance = select("distance", available);

    // Then
    expect(pick(round)).toEqual(shown([]));
    expect(pick(distance)).toEqual(shown([]));
  });
});

describe("selectCardColumns: 所有者の名前", () => {
  // 幅の定数ではなく、幅を変えたときの関係を確かめる。幅は、全ての列が入らない狭さから、全てが入る広さまで1pxずつ走査する。
  const sweep = Array.from({ length: 700 }, (_, i) => i + 1);
  const kinds: CardKind[] = ["round", "distance"];

  it.each(kinds)(
    "%s単位は、点数一覧の距離一覧のセル数が、同じ幅のホームより増えない",
    (kind) => {
      // Given

      // When
      const cells = sweep.map((available) => [
        select(kind, available, {}, listed).cells,
        select(kind, available, {}, full).cells,
      ]);

      // Then
      for (const [list, homeCells] of cells)
        expect(list).toBeLessThanOrEqual(homeCells);
    },
  );

  it.each(kinds)(
    "%s単位は、幅が十分に広ければ点数一覧で所有者の名前と距離一覧の両方を出し、ホームは所有者の名前を出さない",
    (kind) => {
      // Given
      const widest = sweep[sweep.length - 1];

      // When
      const list = select(kind, widest, {}, listed);
      const homeScreen = select(kind, widest, {}, full);

      // Then
      expect(list.owners).toBe(true);
      expect(list.cells).toBeGreaterThan(0);
      expect(homeScreen.owners).toBe(false);
      expect(
        sweep.some((available) => select(kind, available, {}, full).owners),
      ).toBe(false);
    },
  );
});
