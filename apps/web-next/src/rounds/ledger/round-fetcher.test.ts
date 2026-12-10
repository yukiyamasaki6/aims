import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { Database } from "@/database-types";
import { createDatabase, type DbResponse } from "@/server";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import type { ServerRound } from "./core";
import { createRoundFetcher, type RoundReadDatabase } from "./round-fetcher";

const ROUND_COLUMNS =
  "id, name, date, format, bow_type, status, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number))";

const LIVE_ROWS = [
  { op: "is", column: "disabled_at", value: null },
  {
    op: "is",
    column: "disabled_at",
    referencedTable: "distances",
    value: null,
  },
];

const DISTANCE_ORDERS = [
  { column: "position_key", referencedTable: "distances" },
  { column: "id", referencedTable: "distances" },
];

const uuidAt = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const uuids = (count: number) =>
  Array.from({ length: count }, (_, i) => uuidAt(i + 1));

function serverRound(id: string, status = "in_progress"): ServerRound {
  return {
    id,
    name: "午前練習",
    date: "2026-09-15",
    format: "outdoor",
    bow_type: "recurve",
    status: status as ServerRound["status"],
    owners: [
      {
        user_id: "user-1",
        shooter_number: 1,
        created_at: "2026-09-15T00:00:00Z",
        users: { name: "射手" },
      },
    ],
    distances: [
      {
        id: "d-1",
        position_key: "a",
        distance: 70,
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id: "face-1",
        is_marked: true,
        shots: [],
      },
    ],
  };
}

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });
const failed = (status: number): DbResponse => ({
  data: null,
  error: { message: "failed" },
  status,
});

// 問い合わせを記録し、決まった応答を返す接続。集合を返す関数の応答は、呼んだ順の番号で決める。
function recordingDatabase(responses: {
  rounds?: DbResponse;
  owned?: (index: number) => DbResponse;
}) {
  const selects: unknown[] = [];
  const functionReads: { name: string; args: unknown; query: unknown }[] = [];
  const database = {
    select: vi.fn(async (query: unknown) => {
      selects.push(query);
      return responses.rounds ?? ok(null);
    }),
    selectRpc: vi.fn(async (name: string, args: unknown, query: unknown) => {
      functionReads.push({ name, args, query });
      return responses.owned?.(functionReads.length - 1) ?? ok([]);
    }),
  } as unknown as RoundReadDatabase;
  return { database, selects, functionReads };
}

function createFetcher(
  database: RoundReadDatabase,
  options: { offline?: boolean } = {},
) {
  const content = createContentFetcher({
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity: createFakeConnectivity(options.offline),
    clock: createManualClock(),
  });
  return createRoundFetcher({ content, database });
}

describe("写しの取得", () => {
  describe("1つのラウンド", () => {
    it("削除されていないラウンドと距離を、全ての所有者と矢とともに、所有者で絞らずに1回の問い合わせで得て、取得した利用者を添える", async () => {
      // Given
      const row = serverRound("round-1");
      const { database, selects } = recordingDatabase({ rounds: ok(row) });

      // When
      const result = await createFetcher(database).round("round-1");

      // Then
      expect(selects).toEqual([
        {
          table: "rounds",
          columns: ROUND_COLUMNS,
          filters: [{ op: "eq", column: "id", value: "round-1" }, ...LIVE_ROWS],
          orders: DISTANCE_ORDERS,
          single: "maybe",
          retry: true,
        },
      ]);
      expect(result).toEqual({ status: "ok", data: row, userId: "user-1" });
    });

    it("ラウンドが無ければ、nullの結果にする", async () => {
      // Given
      const { database } = recordingDatabase({ rounds: ok(null) });

      // When
      const result = await createFetcher(database).round("round-1");

      // Then
      expect(result).toEqual({ status: "ok", data: null, userId: "user-1" });
    });

    it("問い合わせが失敗すれば、errorにする", async () => {
      // Given
      const { database } = recordingDatabase({ rounds: failed(500) });

      // When
      const result = await createFetcher(database).round("round-1");

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it("通信できないときは、問い合わせずにofflineにする", async () => {
      // Given
      const { database, selects } = recordingDatabase({});

      // When
      const result = await createFetcher(database, { offline: true }).round(
        "round-1",
      );

      // Then
      expect(result).toEqual({ status: "offline" });
      expect(selects).toEqual([]);
    });
  });

  describe("一括の取得", () => {
    it("利用者が所有者の入力中のラウンドと対象のラウンドを、owned_roundsをp_idsなしで読む1回の問い合わせで得る", async () => {
      // Given
      const rows = [
        serverRound(uuidAt(1)),
        serverRound(uuidAt(2), "completed"),
      ];
      const { database, functionReads } = recordingDatabase({
        owned: () => ok(rows),
      });

      // When
      const result = await createFetcher(database).rounds([uuidAt(2)]);

      // Then
      expect(functionReads).toEqual([
        {
          name: "owned_rounds",
          args: {},
          query: {
            columns: ROUND_COLUMNS,
            filters: [
              ...LIVE_ROWS,
              {
                op: "or",
                expression: `status.eq.in_progress,id.in.(${uuidAt(2)})`,
              },
            ],
            orders: DISTANCE_ORDERS,
            retry: true,
          },
        },
      ]);
      expect(result).toEqual({ status: "ok", data: rows, userId: "user-1" });
    });

    it("対象が無ければ、入力中のラウンドだけで絞る", async () => {
      // Given
      const { database, functionReads } = recordingDatabase({});

      // When
      await createFetcher(database).rounds([]);

      // Then
      expect(functionReads.map(({ args, query }) => ({ args, query }))).toEqual(
        [
          {
            args: {},
            query: expect.objectContaining({
              filters: [
                ...LIVE_ROWS,
                { op: "or", expression: "status.eq.in_progress" },
              ],
            }),
          },
        ],
      );
    });

    it("対象が50件までは1回で、51件目からは2回目以降の問い合わせで、対象をp_idsだけで渡して入力中を除き、行を1つにまとめる", async () => {
      // Given
      const { database, functionReads } = recordingDatabase({
        owned: (index) =>
          ok([serverRound(index === 0 ? uuidAt(1) : uuidAt(51), "completed")]),
      });
      const counts: number[] = [];
      for (const n of [50, 51]) {
        const { database: counted, functionReads: reads } = recordingDatabase(
          {},
        );
        await createFetcher(counted).rounds(uuids(n));
        counts.push(reads.length);
      }

      // When
      const result = await createFetcher(database).rounds(uuids(51));

      // Then
      expect(counts).toEqual([1, 2]);
      expect(functionReads[0].query).toMatchObject({
        filters: [
          ...LIVE_ROWS,
          {
            op: "or",
            expression: `status.eq.in_progress,id.in.(${uuids(50).join(",")})`,
          },
        ],
      });
      expect(functionReads[1]).toEqual({
        name: "owned_rounds",
        args: { p_ids: [uuidAt(51)] },
        query: {
          columns: ROUND_COLUMNS,
          filters: [
            ...LIVE_ROWS,
            { op: "neq", column: "status", value: "in_progress" },
          ],
          orders: DISTANCE_ORDERS,
          retry: true,
        },
      });
      expect(result.status === "ok" && result.data.map(({ id }) => id)).toEqual(
        [uuidAt(1), uuidAt(51)],
      );
    });

    it("問い合わせの1つでも失敗したら、全体を失敗にし、行を返さない", async () => {
      // Given
      const { database } = recordingDatabase({
        owned: (index) => (index === 1 ? failed(500) : ok([])),
      });

      // When
      const result = await createFetcher(database).rounds(uuids(51));

      // Then
      expect(result).toEqual({ status: "error" });
    });
  });

  describe("要求のパス", () => {
    it("1つのラウンドは/rest/v1/rounds、一括の取得は/rest/v1/rpc/owned_roundsをGETで読む", async () => {
      // Given
      const fetchMock = vi.fn(
        async (_url: unknown, _init?: RequestInit) =>
          new Response("[]", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      );
      const client = createClient<Database>("http://localhost:54321", "key", {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchMock as unknown as typeof fetch },
      });
      const fetcher = createFetcher(createDatabase<"rounds">(() => client));

      // When
      await fetcher.round("round-1");
      await fetcher.rounds([]);

      // Then
      const requests = fetchMock.mock.calls.map(([url, init]) => ({
        path: new URL(String(url)).pathname,
        method: init?.method,
      }));
      expect(requests).toEqual([
        { path: "/rest/v1/rounds", method: "GET" },
        { path: "/rest/v1/rpc/owned_rounds", method: "GET" },
      ]);
    });
  });
});
