import { beforeEach, describe, expect, it } from "vitest";
import { distanceListItem } from "@/rounds/parts/card-items-test-helpers";
import {
  type SeedTargetFaceKey,
  seedTargetFace,
  seedTargetFaces,
} from "@/rounds/rules/target-face-test-helpers";
import type { DbResponse } from "@/server";
import type { RoundExportItem } from "./csv";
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
  csvColumn,
  csvColumns,
  csvRows,
  textOf,
} from "./csv-test-helpers";
import {
  type ExportEntry,
  exportEntries,
  exportResponder,
  setupHistory,
  USER,
} from "./history-test-helpers";
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";

beforeEach(() => {
  sessionStorage.clear();
});

const FAILED: DbResponse = { data: null, error: { message: "x" }, status: 500 };

// 出力の関数だけが、`entries`を返す。
function exportSetup(
  entries: ExportEntry[],
  rpc?: Parameters<typeof setupHistory>[0],
) {
  const respond = exportResponder(entries);
  return setupHistory({
    rpc: async (_name, args) => respond(args),
    ...rpc,
  });
}

const exportCalls = (rig: ReturnType<typeof setupHistory>) =>
  rig.rpc.mock.calls.filter(([name]) => name === "rounds_export");

type Saved = { file: Blob; name: string };

// 出力の状態が出力中でなくなるまで待つ。
function finished(rig: ReturnType<typeof setupHistory>) {
  const { csvExport } = rig.history;
  return new Promise<void>((resolve) => {
    const check = () => {
      if (csvExport.read() === "running") return;
      stop();
      resolve();
    };
    const stop = csvExport.watch(check);
    check();
  });
}

// 出力を始めて終わるまで待ち、終わりの状態と、保存へ渡したファイルを返す。
async function run(
  rig: ReturnType<typeof setupHistory>,
  input: HistoryInput = DEFAULT_HISTORY_INPUT,
) {
  const saved: Saved[] = [];
  rig.history.csvExport.start(input, (file, name) => {
    saved.push({ file, name });
  });
  await finished(rig);
  return { state: rig.history.csvExport.read(), saved };
}

// 出力に成功して、保存へ1回渡したファイル。
function fileOf(result: Awaited<ReturnType<typeof run>>): Blob {
  if (result.state !== "idle" || result.saved.length !== 1)
    throw new Error(`出力に失敗: ${result.state}, ${result.saved.length}件`);
  return result.saved[0].file;
}

const csvOf = (result: Awaited<ReturnType<typeof run>>) =>
  textOf(fileOf(result));

const FACE_122 = seedTargetFace("A1");
const FACE_80 = seedTargetFace("A2");

// シードの全ての的を持つ端末で、項目を1回で受け取った出力のファイル。
async function csvFileOf(items: RoundExportItem[]): Promise<Blob> {
  const rig = exportSetup(
    items.map((item, index) => ({ id: `r${index}`, item })),
    { faces: async () => ({ status: "ok", data: seedTargetFaces() }) },
  );
  return fileOf(await run(rig));
}

// 1つのラウンドの、見出しを除いた行。
async function rowsOf(item: RoundExportItem): Promise<string[][]> {
  return csvRows(await textOf(await csvFileOf([item])));
}

function columnsOf(rows: string[][], ...columns: CsvColumn[]): string[][] {
  return rows.map((row) =>
    columns.map((column) => row[CSV_COLUMN_NAMES.indexOf(column)]),
  );
}

describe("サーバーの関数への引数", () => {
  const faceId = "a1000000-0000-0000-0000-000000000001";
  const after = { v1: -9500, v2: 0, created_at: "t", id: "round-9" };
  // 全項目を指定した条件。ラウンド構成と距離の指定の両方を持ち、チームの利用者を選んでいる。
  const specified: HistoryInput = {
    unit: "round",
    dateDirection: "asc",
    scoreDirection: "desc",
    format: "indoor",
    bowType: "compound",
    category: "match",
    weather: "light_rain",
    wind: "weak",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    distances: [
      { distance: 50, targetFaceId: faceId },
      { distance: 30, targetFaceId: null },
    ],
    distanceRow: { distance: 70, targetFaceId: faceId },
    teamId: "team-1",
    ownerIds: ["owner-1", "owner-2"],
  };
  // 単位によらない条件の引数。一覧と出力で同じである。
  const commonArgs = {
    p_owner_ids: ["owner-1", "owner-2"],
    p_date_direction: "asc",
    p_score_direction: "desc",
    p_format: "indoor",
    p_bow_type: "compound",
    p_category: "match",
    p_weather: "light_rain",
    p_wind: "weak",
    p_date_from: "2026-05-01",
    p_date_to: "2026-05-31",
  };
  const roundDistances = [
    { distance: 50, target_face_id: faceId },
    { distance: 30, target_face_id: null },
  ];
  const calls = (rig: ReturnType<typeof setupHistory>) =>
    rig.rpc.mock.calls.map(([name, args]) => ({ name, args }));

  it("一覧は、ラウンド単位ならrounds_listを、共通の条件、射つ順のラウンド構成、続きの位置、50件で1回呼び、距離の指定は送らない", async () => {
    // Given
    const rig = setupHistory();

    // When
    await rig.history.loadPage(specified, after);

    // Then
    expect(calls(rig)).toEqual([
      {
        name: "rounds_list",
        args: {
          ...commonArgs,
          p_after: after,
          p_limit: 50,
          p_distances: roundDistances,
        },
      },
    ]);
  });

  it("一覧は、距離単位ならdistances_listを、共通の条件、距離の指定、続きの位置、50件で1回呼び、ラウンド構成は送らない", async () => {
    // Given
    const rig = setupHistory({
      rpc: async () => ({
        data: { distances: [], after: null },
        error: null,
        status: 200,
      }),
    });

    // When
    await rig.history.loadPage({ ...specified, unit: "distance" }, after);

    // Then
    expect(calls(rig)).toEqual([
      {
        name: "distances_list",
        args: {
          ...commonArgs,
          p_after: after,
          p_limit: 50,
          p_distance: { distance: 70, target_face_id: faceId },
        },
      },
    ]);
  });

  it.each([
    ["round", { p_distances: null }],
    ["distance", { p_distance: null }],
  ] as const)(
    "一覧は、単位が%sで指定の無い条件と先頭のページの位置はnullで渡し、チームを選んでいなければ自分だけを送る",
    async (unit, distanceArg) => {
      // Given
      const rig = setupHistory({
        rpc: async () => ({
          data: { rounds: [], distances: [], after: null },
          error: null,
          status: 200,
        }),
      });

      // When
      await rig.history.loadPage({ ...DEFAULT_HISTORY_INPUT, unit }, null);

      // Then
      expect(calls(rig)[0].args).toEqual({
        p_owner_ids: [USER],
        p_date_direction: "desc",
        p_score_direction: null,
        p_format: null,
        p_bow_type: null,
        p_category: null,
        p_weather: null,
        p_wind: null,
        p_date_from: null,
        p_date_to: null,
        p_after: null,
        p_limit: 50,
        ...distanceArg,
      });
    },
  );

  it("出力は、ラウンド単位ならrounds_exportを、一覧と同じ共通の条件とラウンド構成で呼ぶ", async () => {
    // Given
    const rig = setupHistory();

    // When
    await run(rig, specified);

    // Then
    expect(exportCalls(rig).map(([name, args]) => ({ name, args }))).toEqual([
      {
        name: "rounds_export",
        args: {
          ...commonArgs,
          p_distances: roundDistances,
          p_ids: null,
          p_limit: 500,
        },
      },
    ]);
  });

  it("出力は、距離単位の表示中も、共通の条件だけで(ラウンド構成も距離の指定も送らずに)rounds_exportを呼ぶ", async () => {
    // Given
    const rig = setupHistory();

    // When
    await run(rig, { ...specified, unit: "distance" });

    // Then
    expect(exportCalls(rig).map(([, args]) => args)).toEqual([
      { ...commonArgs, p_distances: null, p_ids: null, p_limit: 500 },
    ]);
  });
});

describe("loadPage: 受け付けの数と件数", () => {
  it("結果の`acceptedAt`は、呼んだ時点の受け付けの数で、解決の前の受け付けは含めない", async () => {
    // Given
    const rig = setupHistory();
    rig.accept();

    // When
    const loading = rig.history.loadPage(DEFAULT_HISTORY_INPUT, null);
    rig.accept();
    const result = await loading;

    // Then
    expect(result).toMatchObject({ status: "ok", data: { acceptedAt: 1 } });
  });

  it("件数を指定すると、その件数で関数を呼ぶ", async () => {
    // Given
    const rig = setupHistory();

    // When
    await rig.history.loadPage(DEFAULT_HISTORY_INPUT, null, 120);

    // Then
    expect(rig.rpc).toHaveBeenCalledExactlyOnceWith(
      "rounds_list",
      expect.objectContaining({ p_after: null, p_limit: 120 }),
    );
  });
});

describe("loadPage: 応答の写し", () => {
  const roundSummary = (id: string, overrides: object = {}) => ({
    id,
    name: id,
    date: "2026-09-16",
    format: "outdoor",
    bow_type: "recurve",
    category: "practice",
    weather: null,
    wind: null,
    total: 500,
    distances: [],
    owned: true,
    owner_names: [],
    ...overrides,
  });
  const loaded = async (data: unknown, input = DEFAULT_HISTORY_INPUT) => {
    const rig = setupHistory({
      rpc: async () => ({ data, error: null, status: 200 }),
    });
    const result = await rig.history.loadPage(input, null);
    if (result.status !== "ok") throw new Error("取得に失敗");
    return result.data;
  };

  it.each([
    ["所有者が自分だけ", true, ["わたなべ"], true],
    ["所有者が2人以上", true, ["わたなべ", "佐藤"], false],
    ["自分が所有者でない", false, ["佐藤"], false],
  ])(
    "ラウンド単位で、%sのラウンドは、削除できるかを所有者から決める",
    async (_name, owned, names, deletable) => {
      // Given
      const summary = roundSummary("round-1", { owned, owner_names: names });

      // When
      const page = await loaded({ rounds: [summary], after: null });

      // Then
      expect(page.items[0]).toMatchObject({ deletable });
    },
  );

  it("ラウンド単位は、サーバーの応答の列を、画面の名前へ写す", async () => {
    // Given
    const summary = roundSummary("round-2", {
      name: "午後練習",
      format: "indoor",
      bow_type: "compound",
      category: "match",
      weather: "rain",
      wind: null,
      total: 640,
      distances: [
        { distance: 18, is_marked: true, total: 400 },
        { distance: null, is_marked: false, total: 240 },
      ],
      owned: false,
      owner_names: ["佐藤", "鈴木"],
    });

    // When
    const page = await loaded({ rounds: [summary], after: "next" });

    // Then
    expect(page).toEqual({
      items: [
        {
          id: "round-2",
          name: "午後練習",
          roundDate: "2026-09-16",
          format: "indoor",
          bowType: "compound",
          category: "match",
          weather: "rain",
          wind: null,
          total: 640,
          distances: [
            { distance: 18, isMarked: true, total: 400 },
            { distance: null, isMarked: false, total: 240 },
          ],
          owned: false,
          deletable: false,
          ownerNames: ["佐藤", "鈴木"],
        },
      ],
      after: "next",
      acceptedAt: 0,
    });
  });

  it("ラウンド単位は、ラウンドの種類と射数を、画面の名前へ写す", async () => {
    // Given
    const target = roundSummary("round-3", {
      mode: "target",
      arrow_count: null,
    });
    const blankBale = roundSummary("round-4", {
      mode: "blank_bale",
      arrow_count: 120,
      total: 0,
    });

    // When
    const page = await loaded({ rounds: [target, blankBale], after: null });

    // Then
    expect(page.items).toMatchObject([
      { id: "round-3", mode: "target", arrowCount: null },
      { id: "round-4", mode: "blank_bale", arrowCount: 120 },
    ]);
  });

  it("距離単位は、サーバーの応答の列を画面の名前へ写し、距離がnullならnullのまま写す", async () => {
    // Given
    const summary = (id: string, distance: number | null) => ({
      id,
      round_id: "r-1",
      name: "r-1の名前",
      date: "2026-09-16",
      format: "outdoor",
      bow_type: "recurve",
      category: "match",
      weather: "snow",
      wind: "strong",
      distance,
      is_marked: distance !== null,
      total: 300,
      owner_names: [`${id}の所有者`],
    });

    // When
    const page = await loaded(
      { distances: [summary("d-1", 50), summary("d-2", null)], after: null },
      { ...DEFAULT_HISTORY_INPUT, unit: "distance" },
    );

    // Then
    expect(page.items).toEqual([
      distanceListItem({
        id: "d-1",
        roundId: "r-1",
        name: "r-1の名前",
        roundDate: "2026-09-16",
        category: "match",
        weather: "snow",
        wind: "strong",
        total: 300,
        ownerNames: ["d-1の所有者"],
      }),
      distanceListItem({
        id: "d-2",
        roundId: "r-1",
        name: "r-1の名前",
        roundDate: "2026-09-16",
        category: "match",
        weather: "snow",
        wind: "strong",
        distance: null,
        isMarked: false,
        total: 300,
        ownerNames: ["d-2の所有者"],
      }),
    ]);
  });
});

describe("条件の記憶", () => {
  const input: HistoryInput = {
    ...DEFAULT_HISTORY_INPUT,
    unit: "distance",
    scoreDirection: "desc",
    category: "match",
    weather: "rain",
    wind: "weak",
    distances: [{ distance: 70, targetFaceId: null }],
  };

  it("sessionStorageの`aims:history-view`に、形の版2と利用者のIDを添えて書き、同じ利用者は表示していない単位の指定も含めてそのまま読む", () => {
    // Given
    const rig = setupHistory();

    // When
    rig.history.writeInput(input);

    // Then
    const written = JSON.parse(
      sessionStorage.getItem("aims:history-view") ?? "",
    );
    expect(written["aims:shape-version"]).toBe(2);
    expect(written.value).toMatchObject({ userId: USER, input });
    expect(rig.history.readInput()).toEqual(input);
  });

  it("保存の版1(配布済みの形)の保存は、区分・天気・風を指定なしにして読み、ほかの条件を変えない", () => {
    // Given
    const firstInput = Object.fromEntries(
      Object.entries(input).filter(
        ([key]) => !["category", "weather", "wind"].includes(key),
      ),
    );
    sessionStorage.setItem(
      "aims:history-view",
      JSON.stringify({ version: 2, userId: USER, input: firstInput }),
    );
    const rig = setupHistory();

    // When
    const read = rig.history.readInput();

    // Then
    expect(read).toEqual({
      ...input,
      category: null,
      weather: null,
      wind: null,
    });
  });

  it.each([
    ["何も書いていない", null],
    [
      "別の利用者が書いた",
      JSON.stringify({ version: 2, userId: "user-2", input }),
    ],
  ])("%sときは、既定の条件を返す", (_, stored) => {
    // Given
    if (stored !== null) sessionStorage.setItem("aims:history-view", stored);
    const rig = setupHistory();

    // When
    const read = rig.history.readInput();

    // Then
    expect(read).toEqual(DEFAULT_HISTORY_INPUT);
  });

  it.each([
    ["JSONでない", "{broken"],
    ["形の版が2でない", JSON.stringify({ version: 1, userId: USER, input })],
  ])("保存値が%sときは、既定の条件を返し、保存から消す", (_, stored) => {
    // Given
    sessionStorage.setItem("aims:history-view", stored);
    const rig = setupHistory();

    // When
    const read = rig.history.readInput();

    // Then
    expect(read).toEqual(DEFAULT_HISTORY_INPUT);
    expect(sessionStorage.getItem("aims:history-view")).toBeNull();
  });
});

describe("markReturn", () => {
  it.each([
    [
      "/rounds/history#settings/account",
      "/rounds/history?return=1#settings/account",
    ],
  ])("今の場所が%sなら、ハッシュを保って%sへ置き換える", (here, expected) => {
    // Given
    const rig = setupHistory({ here });

    // When
    rig.history.markReturn();

    // Then
    expect(rig.navigation.rewrite).toHaveBeenCalledWith(expected);
  });
});

describe("csvExport", () => {
  describe("区切った取得", () => {
    it.each([500, 1201])(
      "%i件は、適用済み条件で500件ずつ、残りのIDを順に指定して末尾まで受け取り、全て一度ずつ出力する",
      async (count) => {
        // Given
        const entries = exportEntries(count);
        const rig = exportSetup(entries);
        const ids = entries.map((entry) => entry.id);
        const input: HistoryInput = {
          ...DEFAULT_HISTORY_INPUT,
          unit: "distance",
          format: "outdoor",
          dateFrom: "2026-11-01",
        };
        const continuations = Array.from(
          { length: Math.ceil(count / 500) - 1 },
          (_, index) => ids.slice(500 * (index + 1), 500 * (index + 2)),
        );

        // When
        const result = await run(rig, input);

        // Then
        expect(
          exportCalls(rig).map(([, args]) => [
            args.p_ids,
            args.p_limit,
            args.p_format,
            args.p_date_from,
          ]),
        ).toEqual(
          [null, ...continuations].map((part) => [
            part,
            500,
            "outdoor",
            "2026-11-01",
          ]),
        );
        const text = await csvOf(result);
        expect(csvColumn(text, "name")).toEqual(
          entries.map((entry) => entry.item.name),
        );
        expect(csvColumn(text, "round_number")).toEqual(
          entries.map((_, index) => String(index + 1)),
        );
      },
    );
  });

  describe("ファイルの名前", () => {
    it("保存へ渡す名前は、端末のローカルの日時の`aims_scores_YYYYMMDD_HHmmss.csv`である", async () => {
      // Given
      const rig = exportSetup(exportEntries(1), {
        now: Date.UTC(2026, 0, 2, 15, 4, 5),
        utcOffsetMinutes: 540,
      });

      // When
      const result = await run(rig);

      // Then
      expect(result.saved.map(({ name }) => name)).toEqual([
        "aims_scores_20260103_000405.csv",
      ]);
    });
  });

  describe("対象0件", () => {
    it("対象のIDが無ければ、ファイルを作らず対象0件にする", async () => {
      // Given
      const rig = exportSetup([]);

      // When
      const result = await run(rig);

      // Then
      expect(result).toEqual({ state: "empty", saved: [] });
    });
  });

  describe("取得の失敗", () => {
    // 呼び出しは、失敗する取得までに始まる、出力の取得と的の取得の回数。
    it.each<[string, "offline" | "error", [number, number]]>([
      ["初回", "offline", [1, 0]],
      ["的", "error", [1, 1]],
      ["続き", "error", [2, 1]],
    ])(
      "%sの取得が失敗なら、同じ種類の失敗にしてファイルを返さず、後続を取得しない",
      async (step, expected, calls) => {
        // Given
        const respond = exportResponder(exportEntries(1001));
        let exports = 0;
        const rig = setupHistory({
          rpc: async (_name, args) => {
            exports += 1;
            if (step === "初回") {
              rig.connectivity.goOffline();
              return { data: null, error: { message: "x" }, status: 0 };
            }
            if (step === "続き" && exports === 2) return FAILED;
            return respond(args);
          },
          faces: async () =>
            step === "的"
              ? { status: "error" }
              : { status: "ok", data: [seedTargetFace("A1")] },
        });

        // When
        const result = await run(rig);

        // Then
        expect(result).toEqual({ state: expected, saved: [] });
        expect([
          exportCalls(rig).length,
          rig.fetchTargetFaces.mock.calls.length,
        ]).toEqual(calls);
      },
    );
  });

  describe("出力中の開始", () => {
    it("出力中にもう一度始めても、取得も保存も1回のままである", async () => {
      // Given
      const rig = exportSetup(exportEntries(1));
      const saved: Blob[] = [];
      const save = (file: Blob) => {
        saved.push(file);
      };
      rig.history.csvExport.start(DEFAULT_HISTORY_INPUT, save);

      // When
      rig.history.csvExport.start(DEFAULT_HISTORY_INPUT, save);
      await finished(rig);

      // Then
      expect(exportCalls(rig)).toHaveLength(1);
      expect(saved).toHaveLength(1);
    });
  });

  describe("例外", () => {
    it("保存が例外を投げると、失敗になり、出力中のまま残らない", async () => {
      // Given
      const rig = exportSetup(exportEntries(1));

      // When
      rig.history.csvExport.start(DEFAULT_HISTORY_INPUT, () => {
        throw new Error("保存できない");
      });
      await finished(rig);

      // Then
      expect(rig.history.csvExport.read()).toBe("error");
    });
  });
});

describe("csvExport: CSVのファイル", () => {
  describe("ファイル", () => {
    it("BOM付きの見出し1行に、受け取った順の行をつなぎ、round_numberを受け取った順に1から振る", async () => {
      // Given
      const named = (name: string) => exportItem({ name });

      // When
      const file = await csvFileOf([named("a"), named("b"), named("a")]);

      // Then
      expect([...(await bytesOf(file)).slice(0, 3)]).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
      expect(file.type).toBe("text/csv;charset=utf-8");
      const text = await textOf(file);
      expect(text.split("\r\n")[0]).toBe(
        "round_number,date,name,round_mode,category,format,bow_type,weather,wind,round_total,round_arrows,distance_number,is_marked,distance,size,placement,rings,arrows_per_end,total_ends,distance_mode,distance_total,distance_arrows,end_number,end_total,shot_number,score_str,score_int,shooter_number,shooter_name",
      );
      expect(csvColumns(text, "round_number", "name")).toEqual([
        ["1", "a"],
        ["2", "b"],
        ["3", "a"],
      ]);
    });
  });

  describe("列と値", () => {
    it("矢1本を1行にし、29列に保存値を決まった順に並べて、属性を反復し、射手の番号と名前は矢ごとの値を出し、番号を詰めず、内部IDを出さない", async () => {
      // Given
      const item = exportItem({
        name: "練習",
        category: "match",
        weather: "rain",
        wind: "weak",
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
      const common = [
        ...["1", "2026-11-20", "練習", "target", "match", "outdoor"],
        ...["recurve", "rain", "weak", "19", "3"],
      ];
      const bands = "X-10-9-8-7-6-5-4-3-2-1";
      const first = [
        ...["1", "true", "70", "122", "single", bands, "6", "6"],
        ...["shots", "19", "2"],
      ];
      const second = [
        ...["2", "true", "50", "80", "single", bands, "6", "6"],
        ...["shots", "0", "1"],
      ];
      expect(rows[0]).toHaveLength(29);
      expect(rows[0][4]).toBe("match");
      expect(rows[0][7]).toBe("rain");
      expect(rows[0][8]).toBe("weak");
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
  });

  describe("矢や距離がない項目", () => {
    it.each([
      [
        "矢のない距離は、end_numberからshooter_nameまでを空欄にしてdistance_totalとdistance_arrowsが0の",
        [exportDistance(1, { distance: 50, targetFaceId: FACE_80.id })],
        [
          "0",
          "0",
          "1",
          "true",
          "50",
          "80",
          "single",
          "X-10-9-8-7-6-5-4-3-2-1",
          "6",
          "6",
          "shots",
          "0",
          "0",
          ...Array<string>(7).fill(""),
        ],
      ],
      [
        "距離のないラウンドは、distance_numberからshooter_nameまでを空欄にしてround_totalとround_arrowsが0の",
        [],
        ["0", "0", ...Array<string>(18).fill("")],
      ],
    ])("%s1行を残す", async (_, distances, expected) => {
      // Given
      const item = exportItem({ distances });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(rows).toEqual([
        [
          ...["1", "2026-11-20", "午前練習", "target", "practice", "outdoor"],
          ...["recurve", "", ""],
          ...expected,
        ],
      ]);
    });

    it.each<[string, RoundExportItem["distances"], Partial<RoundExportItem>]>([
      [
        "矢のある距離",
        [exportDistance(1, { shots: exportEnd(1, ["10"]) })],
        {},
      ],
      ["矢のない距離", [exportDistance(1)], {}],
      [
        "小計を入力した距離",
        [exportDistance(1, { mode: "total", total: 300 })],
        {},
      ],
      ["距離のないラウンド", [], {}],
      ["近射", [], { mode: "blank_bale", arrowCount: 120 }],
    ])(
      "天気と風が未設定のとき、%sの行は、weatherとwindを空欄にし、categoryは保存値を出す(文字列のnullにしない)",
      async (_, distances, overrides) => {
        // Given
        const item = exportItem({
          ...overrides,
          distances,
          category: "practice",
          weather: null,
          wind: null,
        });

        // When
        const rows = await rowsOf(item);

        // Then
        expect(columnsOf(rows, "category", "weather", "wind")).toEqual(
          rows.map(() => ["practice", "", ""]),
        );
      },
    );

    it("is_marked・arrows_per_end・total_endsは全ての種別で保存値を出し、未定の距離は空欄にする", async () => {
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
      expect(
        columnsOf(
          rows,
          "is_marked",
          "distance",
          "arrows_per_end",
          "total_ends",
        ),
      ).toEqual([
        ["true", "50", "3", "12"],
        ["false", "", "3", "12"],
        ["true", "70", "6", "6"],
        ["true", "18", "3", "10"],
      ]);
    });
  });

  describe("近射と小計入力の距離", () => {
    const bands = "X-10-9-8-7-6-5-4-3-2-1";
    const roundCells = ["1", "2026-11-20", "午前練習"];
    // 70mの屋外122cmの的、6エンド×6射の距離の、構成までの列(distance_numberからtotal_endsまで)。
    const distanceCells = (number: number) => [
      ...[String(number), "true", "70", "122", "single", bands, "6", "6"],
    ];
    const noShotCells = Array<string>(7).fill("");
    // 6エンド×6射のうち5エンド30本(Mを2本含む)。和は234。
    const thirtyShots = () => [
      ...exportEnd(1, ["10", "9", "9", "8", "M", "7"]),
      ...exportEnd(2, ["M", "9", "9", "8", "8", "7"]),
      ...exportEnd(3, ["9", "9", "9", "8", "8", "7"]),
      ...exportEnd(4, ["9", "9", "9", "8", "8", "7"]),
      ...exportEnd(5, ["9", "9", "9", "8", "8", "7"]),
    ];

    it("近射は1行にし、round_modeはblank_bale、round_totalは空欄、round_arrowsは射数、distance_numberから後は空欄にする", async () => {
      // Given
      const item = exportItem({ mode: "blank_bale", arrowCount: 120 });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(rows).toEqual([
        [
          ...roundCells,
          ...["blank_bale", "practice", "outdoor", "recurve", "", ""],
          ...["", "120"],
          ...Array<string>(18).fill(""),
        ],
      ]);
    });

    it("小計を入力した距離は1行にし、distance_modeはtotal、distance_totalは小計、distance_arrowsは総エンド数×射数/エンド、end_numberから後は空欄にする", async () => {
      // Given
      const item = exportItem({
        distances: [exportDistance(1, { mode: "total", total: 300 })],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(rows).toEqual([
        [
          ...roundCells,
          ...["target", "practice", "outdoor", "recurve", "", ""],
          ...["300", "36"],
          ...distanceCells(1),
          ...["total", "300", "36"],
          ...noShotCells,
        ],
      ]);
    });

    it("小計を入力していない小計入力の距離は1行にし、distance_totalとdistance_arrowsを0にする", async () => {
      // Given
      const item = exportItem({
        distances: [exportDistance(1, { mode: "total", total: null })],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(
        columnsOf(
          rows,
          "round_total",
          "round_arrows",
          "distance_mode",
          "distance_total",
          "distance_arrows",
          "end_number",
        ),
      ).toEqual([["0", "0", "total", "0", "0", ""]]);
    });

    it("素点入力の距離は矢1本を1行にし、distance_modeはshots、distance_arrowsはMを含む記録した矢の本数にする", async () => {
      // Given
      const item = exportItem({
        distances: [exportDistance(1, { shots: thirtyShots() })],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(rows).toHaveLength(30);
      expect(
        new Set(
          columnsOf(
            rows,
            "distance_mode",
            "distance_arrows",
            "round_arrows",
          ).map((values) => values.join(",")),
        ),
      ).toEqual(new Set(["shots,30,30"]));
    });

    it("素点入力の距離と小計入力の距離を持つラウンドは、全ての行のround_totalを2つの小計の和、round_arrowsを射った本数の和にする", async () => {
      // Given
      const item = exportItem({
        distances: [
          exportDistance(1, { shots: thirtyShots() }),
          exportDistance(2, { distance: 50, mode: "total", total: 300 }),
        ],
      });

      // When
      const rows = await rowsOf(item);

      // Then
      expect(
        columnsOf(
          rows,
          "round_mode",
          "round_total",
          "round_arrows",
          "distance_number",
          "distance_total",
        ),
      ).toEqual([
        ...Array.from({ length: 30 }, () => [
          ...["target", "534", "66", "1", "234"],
        ]),
        ["target", "534", "66", "2", "300"],
      ]);
    });
  });

  describe("的", () => {
    it.each<[string, SeedTargetFaceKey, string, string, string]>([
      ["X付き10点的", "A1", "122", "single", "X-10-9-8-7-6-5-4-3-2-1"],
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
    // 引用が要る値。
    it.each([
      ["大会,午後", '"大会,午後"'],
      ['大会"午後"', '"大会""午後"""'],
      ["大会\n午後", '"大会\n午後"'],
    ])(
      "名前「%s」は、区切り・引用符・改行を含むときだけ引用し、原文のまま読み戻せる形で出す",
      async (name, written) => {
        // Given
        const item = exportItem({ name });

        // When
        const text = await textOf(await csvFileOf([item]));

        // Then
        expect(text).toContain(
          `1,2026-11-20,${written},target,practice,outdoor`,
        );
        expect(csvColumns(text, "name").flat()).toEqual([name]);
      },
    );
  });
});
