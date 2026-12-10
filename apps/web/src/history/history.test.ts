import { beforeEach, describe, expect, it } from "vitest";
import type { FetchResult } from "@/action";
import { seedTargetFace } from "@/rounds/rules/target-face-test-helpers";
import type { DbResponse } from "@/server";
import {
  bytesOf,
  CSV_COLUMN_NAMES,
  csvColumn,
  textOf,
} from "./csv-test-helpers";
import type { HistorySnapshot } from "./history";
import {
  type ExportEntry,
  exportEntries,
  exportItemOf,
  exportResponder,
  listResponse,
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

// 成功の値は保存するファイルで、対象0件はファイルを持たない。
function fileOf(result: FetchResult<Blob | null>): Blob {
  if (result.status !== "ok") throw new Error(`出力に失敗: ${result.status}`);
  if (result.data === null) throw new Error("出力にファイルが無い");
  return result.data;
}

const csvOf = (result: FetchResult<Blob | null>) => textOf(fileOf(result));

const run = (
  rig: ReturnType<typeof setupHistory>,
  input: HistoryInput = DEFAULT_HISTORY_INPUT,
  isCurrent = () => true,
) => rig.history.exportRounds({ input, isCurrent });

describe("loadPage", () => {
  it("確かめたセッションの利用者で、条件と続きの位置から1ページを取得し、画面の項目にして返す", async () => {
    // Given
    const rig = setupHistory({
      rpc: async () => listResponse(["a", "b"], "b"),
    });

    // When
    const result = await rig.history.loadPage(DEFAULT_HISTORY_INPUT, "x");

    // Then
    expect(rig.rpc).toHaveBeenCalledWith(
      "rounds_list",
      expect.objectContaining({ p_owner_ids: [USER], p_after: "x" }),
    );
    expect(result).toEqual({
      status: "ok",
      data: {
        items: [
          expect.objectContaining({ id: "a" }),
          expect.objectContaining({ id: "b" }),
        ],
        after: "b",
      },
    });
  });

  it("オフラインなら取得せず、失敗はそのまま返す", async () => {
    // Given
    const offline = setupHistory({ offline: true });
    const failed = setupHistory({ rpc: async () => FAILED });

    // When
    const results = await Promise.all(
      [offline, failed].map((rig) =>
        rig.history.loadPage(DEFAULT_HISTORY_INPUT, null),
      ),
    );

    // Then
    expect(results).toEqual([{ status: "offline" }, { status: "error" }]);
    expect(offline.rpc).not.toHaveBeenCalled();
  });
});

describe("loadPeople", () => {
  it("「チーム」「ユーザー」の選択肢は、チームのメンバーの照会の結果をそのまま返す", async () => {
    // Given
    const rig = setupHistory({
      people: async () => ({ status: "error" }),
    });

    // When
    const result = await rig.history.loadPeople();

    // Then
    expect(result).toEqual({ status: "error" });
    expect(rig.fetchPeople).toHaveBeenCalledOnce();
  });
});

describe("条件の記憶(X-2、R-D13)", () => {
  const input: HistoryInput = {
    ...DEFAULT_HISTORY_INPUT,
    unit: "distance",
    scoreDirection: "desc",
    distances: [{ distance: 70, targetFaceId: null }],
  };

  it("sessionStorageの`aims:history-view`に、形の版2と利用者のIDを添えて書き、同じ利用者は表示していない単位の指定も含めてそのまま読む", () => {
    // Given
    const rig = setupHistory();

    // When
    rig.history.writeInput(input);

    // Then
    expect(
      JSON.parse(sessionStorage.getItem("aims:history-view") ?? ""),
    ).toEqual({ version: 2, userId: USER, input });
    expect(rig.history.readInput()).toEqual(input);
  });

  it.each([
    ["何も書いていない", null],
    [
      "保存値の形の版が違う",
      JSON.stringify({ version: 1, userId: USER, input }),
    ],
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
});

describe("戻ったときの表示の記憶(R-D12)", () => {
  const snapshot: HistorySnapshot = {
    page: { items: [], after: null },
    excluded: new Set(["x"]),
    people: null,
    scrollTop: 120,
  };

  it("記憶した表示を読め、消すと読めない。何も書いていなければnull", () => {
    // Given
    const rig = setupHistory();
    const before = rig.history.recall();

    // When
    rig.history.remember(snapshot);
    const written = rig.history.recall();
    rig.history.remember(null);

    // Then
    expect([before, written, rig.history.recall()]).toEqual([
      null,
      snapshot,
      null,
    ]);
  });

  it("読める範囲が変わった通知(ラウンドから外れた、所有者を増減した)で、記憶を捨てる", () => {
    // Given
    const rig = setupHistory();
    rig.history.remember(snapshot);

    // When
    rig.changeAccess();

    // Then
    expect(rig.history.recall()).toBeNull();
  });
});

describe("markReturn", () => {
  it.each([
    [
      "/rounds/history#settings/account",
      "/rounds/history?return=1#settings/account",
    ],
    ["/rounds/history", "/rounds/history?return=1"],
  ])("今の場所が%sなら、ハッシュを保って%sへ置き換える", (here, expected) => {
    // Given
    const rig = setupHistory({ here });

    // When
    rig.history.markReturn();

    // Then
    expect(rig.navigation.replace).toHaveBeenCalledWith(expected);
  });
});

describe("whenOnline", () => {
  it("オフラインなら、通信が戻ったときに1回だけ呼ぶ", () => {
    // Given
    const rig = setupHistory({ offline: true });
    const calls: string[] = [];
    rig.history.whenOnline(() => calls.push("online"));

    // When
    rig.connectivity.goOnline();
    rig.connectivity.goOffline();
    rig.connectivity.goOnline();

    // Then
    expect(calls).toEqual(["online"]);
  });
});

describe("csvFileName", () => {
  it("端末のローカルの日時で、`aims_scores_YYYYMMDD_HHmmss.csv`の名前にする(R-D16)", () => {
    // Given
    const rig = setupHistory({
      now: Date.UTC(2026, 0, 2, 15, 4, 5),
      utcOffsetMinutes: 540,
    });

    // When
    const name = rig.history.csvFileName();

    // Then
    expect(name).toBe("aims_scores_20260103_000405.csv");
  });
});

describe("exportRounds(R-D15、S-33)", () => {
  describe("区切った取得", () => {
    it.each([1, 500, 501, 1201])(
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
        expect(csvColumn(await csvOf(result), "name")).toEqual(
          entries.map((entry) => entry.item.name),
        );
      },
    );
  });

  describe("ファイル", () => {
    it("BOM付きの見出し1行に、受け取った順の行をつないだ1つのファイルにする", async () => {
      // Given
      const entries = exportEntries(1001);
      const rig = exportSetup(entries);

      // When
      const result = await run(rig);

      // Then
      expect([...(await bytesOf(fileOf(result))).slice(0, 3)]).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
      expect(fileOf(result).type).toBe("text/csv;charset=utf-8");
      const lines = (await csvOf(result)).split("\r\n");
      expect(lines).toHaveLength(1003);
      expect(lines.at(-1)).toBe("");
      expect(lines[0]).toBe(CSV_COLUMN_NAMES.join(","));
      expect(lines.filter((line) => line === lines[0])).toHaveLength(1);
      expect(lines.slice(1, -1).map((line) => line.split(",")[2])).toEqual(
        entries.map((entry) => `名前-${entry.id}`),
      );
    });

    it("round_numberは、回をまたいでも、受け取った順で1から振り、同じ名前の別のラウンドは別の番号にする", async () => {
      // Given
      const entries: ExportEntry[] = [
        { id: "rA", item: exportItemOf("rA") },
        { id: "rC", item: { ...exportItemOf("rC"), name: "名前-rA" } },
        ...exportEntries(501).slice(2),
      ];
      const rig = exportSetup(entries);

      // When
      const result = await run(rig);

      // Then
      expect(exportCalls(rig)).toHaveLength(2);
      expect(csvColumn(await csvOf(result), "round_number")).toEqual(
        entries.map((_, index) => String(index + 1)),
      );
    });

    it("対象のIDが無ければ、ファイルを作らず対象0件にする", async () => {
      // Given
      const rig = exportSetup([]);

      // When
      const result = await run(rig);

      // Then
      expect(result).toEqual({ status: "ok", data: null });
    });

    it("的は、出力の時点でラウンドの生成物から取得する", async () => {
      // Given
      const rig = exportSetup(exportEntries(1));

      // When
      await run(rig);

      // Then
      expect(rig.fetchTargetFaces).toHaveBeenCalledOnce();
    });
  });

  describe("取得の失敗", () => {
    // 呼び出しは、失敗する取得までに始まる、出力の取得と的の取得の回数。
    it.each<[string, FetchResult<never>, [number, number]]>([
      ["初回", { status: "offline" }, [1, 0]],
      ["的", { status: "error" }, [1, 1]],
      ["続き", { status: "error" }, [2, 1]],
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
        expect(result).toEqual(expected);
        expect([
          exportCalls(rig).length,
          rig.fetchTargetFaces.mock.calls.length,
        ]).toEqual(calls);
      },
    );
  });

  describe("実行の無効化", () => {
    // 無効かは、的の取得と続きの取得の前に確かめる。
    it.each<["初回" | "的" | "続き", [number, number]]>([
      ["初回", [1, 0]],
      ["的", [1, 1]],
      ["続き", [2, 1]],
    ])(
      "%sの取得中に無効になったら、次の取得を始めず失敗で終える",
      async (step, expected) => {
        // Given
        const respond = exportResponder(exportEntries(1001));
        let current = true;
        const invalidate = (at: string) => {
          if (at === step) current = false;
        };
        const rig = setupHistory({
          rpc: async (_name, args) => {
            invalidate(args.p_ids === null ? "初回" : "続き");
            return respond(args);
          },
          faces: async () => {
            invalidate("的");
            return { status: "ok", data: [seedTargetFace("A1")] };
          },
        });

        // When
        const result = await run(rig, DEFAULT_HISTORY_INPUT, () => current);

        // Then
        expect([
          exportCalls(rig).length,
          rig.fetchTargetFaces.mock.calls.length,
        ]).toEqual(expected);
        expect(result).toEqual({ status: "error" });
      },
    );
  });
});
