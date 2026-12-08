import { describe, expect, it, vi } from "vitest";
import type { SessionReading } from "@/features/auth/application/session";
import { createFakeSessionReader } from "@/features/auth/application/session-reader-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import type { FetchResult } from "../domain/fetch-status";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";
import type { QueryOutcome } from "../domain/query-outcome";
import type { RoundExportItem, RoundExportPage } from "../domain/round-export";
import {
  bytesOf,
  CSV_COLUMN_NAMES,
  csvColumn,
  textOf,
} from "../domain/round-export-csv-test-helpers";
import {
  exportDistance,
  exportEnd,
  exportItem,
} from "../domain/round-export-test-helpers";
import { seedTargetFace } from "../domain/target-face-test-helpers";
import { createContentFetcher } from "./content-fetcher";
import { createRoundExport } from "./round-export";
import { createRoundFetching, type RoundQueries } from "./round-fetching";

const FACE_122 = seedTargetFace("A1");

type ExportRequest = Parameters<RoundQueries["exportPage"]>[0];
type Entry = { id: string; item: RoundExportItem };

// 1項目。名前は`名前-<ラウンドID>`で、70mの1距離に10点の矢が1本ある。
function itemOf(roundId: string): RoundExportItem {
  return exportItem(roundId, {
    name: `名前-${roundId}`,
    distances: [
      exportDistance(1, {
        targetFaceId: FACE_122.id,
        shots: exportEnd(1, ["10"]),
      }),
    ],
  });
}

// ラウンド単位の対象。項目のIDはラウンドのID。件数の境界を超える数の項目は、区切りが検証の対象である。
function roundEntries(count: number): Entry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `r${index}`,
    item: itemOf(`r${index}`),
  }));
}

type Options = { entries?: Entry[] };

// 問い合わせ(出力と的)、認証の読み手、時計、接続だけを偽物にし、取得とdomainは実物を使う。
// 偽の出力の問い合わせは、指定された件数とIDに応じて項目を返す。
function setup(options: Options = {}) {
  const clock = createManualClock(1000);
  const connectivity = createFakeConnectivity();
  const auth: { reading: SessionReading } = {
    reading: { status: "authenticated", userId: "user-1" },
  };
  const { sessionReader } = createFakeSessionReader([async () => auth.reading]);
  const entries = options.entries ?? roundEntries(1);
  const byId = new Map(entries.map((entry) => [entry.id, entry.item]));
  const allIds = entries.map((entry) => entry.id);
  const respond = ({
    ids,
    size,
  }: ExportRequest): QueryOutcome<RoundExportPage> => ({
    status: "ok",
    data: {
      ids: ids === null ? allIds : [],
      items: (ids ?? allIds.slice(0, size)).flatMap((id) => byId.get(id) ?? []),
    },
  });
  const exportPage = vi.fn<RoundQueries["exportPage"]>(async (request) =>
    respond(request),
  );
  const targetFaces = vi.fn<RoundQueries["targetFaces"]>(async () => ({
    status: "ok",
    data: [FACE_122],
  }));
  const queries: RoundQueries = {
    exportPage,
    targetFaces,
    roundDetail: vi.fn(),
    roundDetails: vi.fn(),
    roundsList: vi.fn(),
    presets: vi.fn(),
    historyPeople: vi.fn(),
  };
  const fetching = createRoundFetching({
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    queries,
    snapshots: { load: () => null, save: vi.fn(), update: vi.fn() },
  });
  const roundExport = createRoundExport({ fetching });
  const input: HistoryInput = DEFAULT_HISTORY_INPUT;
  const run = (
    overrides: { input?: HistoryInput; isCurrent?: () => boolean } = {},
  ) =>
    roundExport.exportRounds({
      input: overrides.input ?? input,
      isCurrent: overrides.isCurrent ?? (() => true),
    });
  return {
    run,
    input,
    ids: allIds,
    respond,
    exportPage,
    targetFaces,
    auth,
    clock,
    connectivity,
  };
}

type Rig = ReturnType<typeof setup>;

// 成功の値は保存するファイルで、対象0件はファイルを持たない。
function fileOf(result: FetchResult<Blob | null>): Blob {
  if (result.status !== "ok") throw new Error(`出力に失敗: ${result.status}`);
  if (result.data === null) throw new Error("出力にファイルが無い");
  return result.data;
}

async function csvOf(result: FetchResult<Blob | null>) {
  return textOf(fileOf(result));
}

describe("createRoundExport", () => {
  describe("区切った取得", () => {
    it.each([1, 500, 501, 1201])(
      "%i件は、適用済み条件で500件ずつ、残りのIDを順に指定して末尾まで受け取り、全て一度ずつ出力する",
      async (count) => {
        // Given
        const rig = setup({ entries: roundEntries(count) });
        const input: HistoryInput = {
          ...rig.input,
          unit: "distance",
          format: "outdoor",
          dateFrom: "2026-11-01",
        };
        const continuations = Array.from(
          { length: Math.ceil(count / 500) - 1 },
          (_, index) => rig.ids.slice(500 * (index + 1), 500 * (index + 2)),
        );

        // When
        const result = await rig.run({ input });

        // Then
        expect(rig.exportPage.mock.calls.map(([request]) => request)).toEqual(
          [null, ...continuations].map((ids) => ({
            userId: "user-1",
            input,
            ids,
            size: 500,
          })),
        );
        expect(csvColumn(await csvOf(result), "name")).toEqual(
          roundEntries(count).map((entry) => entry.item.name),
        );
      },
    );
  });

  describe("ファイル", () => {
    it("BOM付きの見出し1行に、受け取った順の行をつないだ1つのファイルにする", async () => {
      // Given
      const rig = setup({ entries: roundEntries(1001) });

      // When
      const result = await rig.run();

      // Then
      expect(result).toEqual({ status: "ok", data: expect.any(Blob) });
      expect([...(await bytesOf(fileOf(result))).slice(0, 3)]).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
      const lines = (await csvOf(result)).split("\r\n");
      expect(lines).toHaveLength(1003);
      expect(lines.at(-1)).toBe("");
      expect(lines[0]).toBe(CSV_COLUMN_NAMES.join(","));
      expect(lines.filter((line) => line === lines[0])).toHaveLength(1);
      expect(lines.slice(1, -1).map((line) => line.split(",")[2])).toEqual(
        rig.ids.map((id) => `名前-${id}`),
      );
    });

    it("round_numberは、回をまたいでも、受け取った順で1から振り、同じ名前の別のラウンドは別の番号にする", async () => {
      // Given
      const sameName = { ...itemOf("rC"), name: "名前-rA" };
      const entries: Entry[] = [
        { id: "rA", item: itemOf("rA") },
        { id: "rC", item: sameName },
        ...roundEntries(501).slice(2),
      ];
      const rig = setup({ entries });

      // When
      const result = await rig.run();

      // Then
      const numbers = csvColumn(await csvOf(result), "round_number");
      expect(rig.exportPage).toHaveBeenCalledTimes(2);
      expect(numbers).toEqual(entries.map((_, index) => String(index + 1)));
    });

    it("対象のIDが無ければ、ファイルを作らず対象0件にする", async () => {
      // Given
      const rig = setup({ entries: [] });

      // When
      const result = await rig.run();

      // Then
      expect(result).toEqual({ status: "ok", data: null });
    });
  });

  describe("取得の失敗", () => {
    type Step = "初回" | "的" | "続き";
    type Kind = "オフライン" | "サインインが必要" | "失敗";

    // 問い合わせの失敗を、種類ごとに起こす。
    function failWith(rig: Rig, kind: Kind) {
      return async (): Promise<QueryOutcome<never>> => {
        if (kind === "オフライン") {
          rig.connectivity.goOffline();
          return { status: "comm-failure" };
        }
        if (kind === "サインインが必要") {
          rig.auth.reading = { status: "unauthenticated" };
          return { status: "auth-rejected" };
        }
        return { status: "failed" };
      };
    }

    // 呼び出しは、失敗する取得までに始まる、出力の取得と的の取得の回数。
    it.each<[Step, Kind, unknown, [number, number]]>([
      ["初回", "オフライン", { status: "offline" }, [1, 0]],
      ["的", "サインインが必要", { status: "error" }, [1, 1]],
      ["続き", "失敗", { status: "error" }, [2, 1]],
    ])(
      "%sの取得が%sなら、同じ種類の失敗にしてファイルを返さず、後続を取得しない",
      async (step, kind, expected, calls) => {
        // Given
        const rig = setup({ entries: roundEntries(1001) });
        if (step === "初回") {
          rig.exportPage.mockImplementationOnce(failWith(rig, kind));
        }
        if (step === "的") {
          rig.targetFaces.mockImplementationOnce(failWith(rig, kind));
        }
        if (step === "続き") {
          rig.exportPage
            .mockImplementationOnce(async (request) => rig.respond(request))
            .mockImplementationOnce(failWith(rig, kind));
        }

        // When
        const result = await rig.run();

        // Then
        expect(result).toEqual(expected);
        expect([
          rig.exportPage.mock.calls.length,
          rig.targetFaces.mock.calls.length,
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
      "%sの取得中に無効になったら、次の続きの取得を始めない",
      async (step, expected) => {
        // Given
        const rig = setup({ entries: roundEntries(1001) });
        let current = true;
        const invalidate = (at: string) => {
          if (at === step) current = false;
        };
        rig.exportPage.mockImplementation(async (request) => {
          invalidate(request.ids === null ? "初回" : "続き");
          return rig.respond(request);
        });
        rig.targetFaces.mockImplementation(async () => {
          invalidate("的");
          return { status: "ok", data: [FACE_122] };
        });

        // When
        await rig.run({ isCurrent: () => current });

        // Then
        expect([
          rig.exportPage.mock.calls.length,
          rig.targetFaces.mock.calls.length,
        ]).toEqual(expected);
      },
    );
  });
});
