import { describe, expect, it } from "vitest";
import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";
import type { QueryOutcome } from "../domain/query-outcome";
import { ROUND_PRESET_SELECT } from "./reference-query-constants";
import { createRoundQueries } from "./round-queries";
import type { RoundsDbSchema } from "./rounds-db-schema";

// 問い合わせの値が検証対象で、表の名前の型引数は区別しない。
type Query = Parameters<DatabaseGateway<RoundsDbSchema>["select"]>[0];

// 集合を返す関数の問い合わせ1回分の、名前と引数と読み方。
type FunctionRead = {
  name: string;
  args: { p_ids?: string[] };
  query: Parameters<DatabaseGateway<RoundsDbSchema>["selectRpc"]>[2];
};

const listRequest = {
  userId: "user-1",
  input: DEFAULT_HISTORY_INPUT,
  after: null,
};

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });
const failed = (
  status: number,
  error: DbResponse["error"] = null,
): DbResponse => ({
  data: null,
  error,
  status,
});

// 成功した結果のデータ。成功でなければundefined。
function dataOf<T>(outcome: QueryOutcome<T>): T | undefined {
  return outcome.status === "ok" ? outcome.data : undefined;
}

type Responses = {
  rounds: DbResponse | ((roundsQueryIndex: number) => DbResponse);
  target_faces: DbResponse;
  preset_rounds?: DbResponse;
  rounds_list?: DbResponse;
  distances_list?: DbResponse;
  // 出力の関数(rounds_export)の応答。
  exports?: DbResponse;
  teams?: DbResponse;
};

// データベースの境界を、表ごとの応答を返し、受けた問い合わせを記録するゲートウェイで模す。
function makeDatabase(responses: Responses) {
  const queries: Query[] = [];
  const functionReads: FunctionRead[] = [];
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  let roundsCount = 0;
  const database: DatabaseGateway<RoundsDbSchema> = {
    async select(query) {
      queries.push(query as unknown as Query);
      const others: Record<string, DbResponse> = {
        target_faces: responses.target_faces,
        preset_rounds: responses.preset_rounds ?? ok(null),
        teams: responses.teams ?? ok([]),
      };
      if (query.table in others) return others[query.table];
      const source = responses.rounds;
      return typeof source === "function" ? source(roundsCount++) : source;
    },
    async selectRpc(name, args, query) {
      functionReads.push({
        name,
        args: args as FunctionRead["args"],
        query: query as unknown as FunctionRead["query"],
      });
      const source = responses.rounds;
      return typeof source === "function" ? source(roundsCount++) : source;
    },
    async update() {
      throw new Error("取得は更新を使わない");
    },
    async delete() {
      throw new Error("取得は削除を使わない");
    },
    async rpc(name, args) {
      if (name === "rounds_export") {
        rpcCalls.push({ name, args: args as Record<string, unknown> });
        return (responses.exports ?? ok({ ids: [], items: [] })) as never;
      }
      if (name !== "rounds_list" && name !== "distances_list")
        throw new Error("取得は履歴と出力以外のRPCを使わない");
      rpcCalls.push({ name, args: args as Record<string, unknown> });
      // 応答の型は呼び出しごとの生成型で、ここでは値だけを返す。
      if (name === "distances_list") {
        return (responses.distances_list ??
          ok({ distances: [], after: null })) as never;
      }
      return (responses.rounds_list ??
        ok({ rounds: [], after: null })) as never;
    },
  };
  return {
    queries,
    functionReads,
    rpcCalls,
    queries_of: (table: string) => queries.filter((q) => q.table === table),
    createQueries: () => createRoundQueries(database),
  };
}

const distanceA = {
  id: "d-a",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: "face-1",
  is_marked: true,
};
const shotA = {
  distance_id: "d-a",
  end_number: 1,
  shooter_number: 2,
  score_str: "X",
  score_int: 10,
  shot_number: 1,
};

const round = {
  id: "round-1",
  name: "午前練習",
  date: "2026-09-15",
  format: "outdoor",
  bow_type: "recurve",
  status: "completed",
  owners: [
    {
      user_id: "user-1",
      shooter_number: 1,
      created_at: "2026-09-15T00:00:00+00:00",
      users: { name: "わたなべ" },
    },
  ],
  distances: [
    {
      ...distanceA,
      disabled_at: null,
      shots: [{ ...shotA, disabled_at: null }],
    },
  ],
};

function face(id: string) {
  return {
    id,
    placement: "single",
    size: 122,
    format: "outdoor",
    bow_type: ["recurve"],
    target_face_spots: [],
  };
}

describe("roundDetail", () => {
  it("ラウンド(射手の番号と名前を持つ全ての所有者・距離・射手番号を持つ記録を含む)だけを所有者で絞らずに1回取得し、矢のIDは取得しない", async () => {
    // Given
    const database = makeDatabase({ rounds: ok(round), target_faces: ok([]) });

    // When
    await database.createQueries().roundDetail("round-1", "user-1");

    // Then
    // 論理削除された距離・記録も取得する(取り消した矢の射手を保つため)。
    expect(database.queries).toEqual([
      {
        table: "rounds",
        columns:
          "id, name, date, format, bow_type, status, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, disabled_at, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number, disabled_at))",
        filters: [
          { op: "eq", column: "id", value: "round-1" },
          { op: "is", column: "disabled_at", value: null },
        ],
        orders: [
          { column: "position_key", referencedTable: "distances" },
          { column: "id", referencedTable: "distances" },
        ],
        single: "maybe",
        retry: true,
      },
    ]);
  });

  it("ラウンドの行を写さずにそのまま返す", async () => {
    // Given
    const disabledAt = "2026-09-16T00:00:00Z";
    const row = {
      ...round,
      distances: [
        {
          ...round.distances[0],
          shots: [{ ...shotA, disabled_at: disabledAt }],
        },
      ],
    };
    const database = makeDatabase({
      rounds: ok(row),
      target_faces: ok([]),
    });

    // When
    const response = await database
      .createQueries()
      .roundDetail("round-1", "user-1");

    // Then
    expect(response).toEqual({ status: "ok", data: row });
  });

  it("ラウンドが無ければ、okのnullにする", async () => {
    // Given
    const missing = makeDatabase({ rounds: ok(null), target_faces: ok([]) });

    // When
    const notFound = await missing.createQueries().roundDetail("r", "user-1");

    // Then
    expect(notFound).toEqual({ status: "ok", data: null });
  });

  it("通信失敗(status 0)はcomm-failure、401はauth-rejected、サーバーエラーはfailedにする", async () => {
    // Given
    const jwt = { code: "PGRST301", message: "jwt" };
    const comm = makeDatabase({ rounds: failed(0), target_faces: ok([]) });
    const rejected = makeDatabase({
      rounds: failed(401, jwt),
      target_faces: ok([]),
    });
    const errored = makeDatabase({
      rounds: failed(500, { message: "round" }),
      target_faces: ok([]),
    });

    // When
    const first = await comm.createQueries().roundDetail("r", "user-1");
    const second = await rejected.createQueries().roundDetail("r", "user-1");
    const third = await errored.createQueries().roundDetail("r", "user-1");

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "auth-rejected" });
    expect(third).toEqual({ status: "failed" });
  });
});

describe("再試行の指定", () => {
  it("個別の取得と一括の取得は、ラウンドの全ての問い合わせと一括の取得の的のselectにretry: trueを付ける", async () => {
    // Given
    const detailDatabase = makeDatabase({
      rounds: ok(round),
      target_faces: ok([]),
    });
    const batchDatabase = makeDatabase({
      rounds: ok([]),
      target_faces: ok([]),
    });
    const ids = Array.from({ length: 120 }, (_, i) => `id-${i}`);

    // When
    await detailDatabase.createQueries().roundDetail("round-1", "user-1");
    await batchDatabase.createQueries().roundDetails(ids, "user-1");

    // Then
    const retries = [
      ...detailDatabase.queries,
      ...batchDatabase.queries,
      ...batchDatabase.functionReads.map((read) => read.query),
    ].map((query) => query.retry);
    expect(batchDatabase.functionReads).toHaveLength(3);
    expect(retries).toHaveLength(5);
    expect(retries.every((retry) => retry === true)).toBe(true);
  });

  it("プリセットの取得はretryを付けない", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: ok([]),
      preset_rounds: ok([]),
    });
    const queries = database.createQueries();

    // When
    await queries.presets("user-1");
    await queries.roundsList(listRequest);

    // Then
    expect(database.queries.length).toBe(1);
    expect(database.queries.map((query) => query.retry)).toEqual([undefined]);
  });
});

describe("roundDetails", () => {
  const uuid1 = "11111111-1111-4111-8111-111111111111";
  const uuid2 = "22222222-2222-4222-8222-222222222222";
  const uuidAt = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const uuids = (count: number) =>
    Array.from({ length: count }, (_, i) => uuidAt(i + 1));

  const notDisabled = { op: "is", column: "disabled_at", value: null };
  const ownedColumns =
    "id, name, date, format, bow_type, status, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, disabled_at, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number, disabled_at))";
  const distanceOrders = [
    { column: "position_key", referencedTable: "distances" },
    { column: "id", referencedTable: "distances" },
  ];

  // 先頭の取得は条件のorに、続きの取得は関数の引数に、指定したIDを並べる。
  function idsOf(read: FunctionRead): string[] {
    if (read.args.p_ids) return read.args.p_ids;
    const orFilter = read.query.filters?.find((f) => f.op === "or");
    const listed =
      orFilter?.op === "or"
        ? orFilter.expression.split("id.in.(")[1]
        : undefined;
    return listed ? listed.replace(")", "").split(",") : [];
  }

  it("入力中のラウンドと指定したラウンドを、owned_roundsをp_idsなしで読む1回の取得で得る", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([
        { ...round, id: uuid1, status: "in_progress" },
        { ...round, id: uuid2 },
      ]),
      target_faces: ok([face("face-1")]),
    });

    // When
    const response = await database
      .createQueries()
      .roundDetails([uuid2], "user-1");

    // Then
    expect(database.functionReads).toEqual([
      {
        name: "owned_rounds",
        args: {},
        query: {
          columns: ownedColumns,
          filters: [
            notDisabled,
            { op: "or", expression: `status.eq.in_progress,id.in.(${uuid2})` },
          ],
          orders: distanceOrders,
          retry: true,
        },
      },
    ]);
    expect(database.functionReads[0].args).not.toHaveProperty("p_ids");
    expect(dataOf(response)?.rounds.map((r) => r.id)).toEqual([uuid1, uuid2]);
    expect(dataOf(response)?.targetFaces).toEqual([face("face-1")]);
    expect(database.queries_of("target_faces")[0].filters).toBeUndefined();
  });

  it("指定したラウンドが無ければ、p_idsなしで入力中のラウンドだけで絞る", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });

    // When
    await database.createQueries().roundDetails([], "user-1");

    // Then
    expect(database.functionReads).toHaveLength(1);
    expect(database.functionReads[0].args).not.toHaveProperty("p_ids");
    expect(database.functionReads[0].query.filters).toEqual([
      notDisabled,
      { op: "or", expression: "status.eq.in_progress" },
    ]);
  });

  it("50件までは1回の取得で、51件目から取得が増え、2回目以降は指定IDをp_idsだけで渡して入力中を除く", async () => {
    // Given
    const counts: Record<number, FunctionRead[]> = {};

    // When
    for (const n of [0, 50, 51]) {
      const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });
      await database.createQueries().roundDetails(uuids(n), "user-1");
      counts[n] = database.functionReads;
    }

    // Then
    expect([0, 50, 51].map((n) => counts[n].length)).toEqual([1, 1, 2]);
    expect(counts[50][0].args).not.toHaveProperty("p_ids");
    expect(counts[51][0].args).not.toHaveProperty("p_ids");
    expect(counts[51][0].query.filters).toEqual([
      notDisabled,
      {
        op: "or",
        expression: `status.eq.in_progress,id.in.(${uuids(50).join(",")})`,
      },
    ]);
    expect(counts[51][1]).toEqual({
      name: "owned_rounds",
      args: { p_ids: [uuidAt(51)] },
      query: {
        columns: ownedColumns,
        filters: [
          notDisabled,
          { op: "neq", column: "status", value: "in_progress" },
        ],
        orders: distanceOrders,
        retry: true,
      },
    });
  });

  it("一括の取得は表roundsを読まず、全てowned_roundsを読む", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });
    const queries = database.createQueries();

    // When
    await queries.roundDetails(uuids(51), "user-1");

    // Then
    expect(database.queries_of("rounds")).toEqual([]);
    expect(database.functionReads.map((read) => read.name)).toEqual([
      "owned_rounds",
      "owned_rounds",
    ]);
  });

  it("300件では、取得が6回に分かれ、2回目以降は指定IDを条件に並べず、各取得のIDは50件で、全IDが重複なく1回ずつ含まれる", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });
    const all = uuids(300);

    // When
    await database.createQueries().roundDetails(all, "user-1");

    // Then
    const [first, ...rest] = database.functionReads;
    const sent = database.functionReads.map(idsOf);
    expect(sent).toHaveLength(6);
    expect(first.args).not.toHaveProperty("p_ids");
    expect(rest.map((read) => read.args.p_ids?.length)).toEqual([
      50, 50, 50, 50, 50,
    ]);
    for (const read of rest) {
      expect(read.query.filters).toEqual([
        notDisabled,
        { op: "neq", column: "status", value: "in_progress" },
      ]);
    }
    expect(sent[0]).toHaveLength(50);
    expect(sent.flat()).toEqual(all);
  });

  it("複数の取得の行を1つにまとめ、同じIDは先の行を使う", async () => {
    // Given
    const dup = uuidAt(51);
    const database = makeDatabase({
      rounds: (index) =>
        index === 0
          ? ok([
              { ...round, id: uuidAt(1), status: "in_progress" },
              { ...round, id: dup, name: "先の行" },
            ])
          : ok([{ ...round, id: dup, name: "後の行" }]),
      target_faces: ok([]),
    });

    // When
    const response = await database
      .createQueries()
      .roundDetails(uuids(51), "user-1");

    // Then
    expect(dataOf(response)?.rounds.map((r) => [r.id, r.name])).toEqual([
      [uuidAt(1), round.name],
      [dup, "先の行"],
    ]);
  });

  it("的の取得が列の不一致で失敗すると、ラウンドの取得が成功していても全体を失敗とする", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([{ ...round, id: uuid1 }]),
      target_faces: failed(400, {
        code: "42703",
        message: "column target_faces.placement does not exist",
      }),
    });

    // When
    const response = await database
      .createQueries()
      .roundDetails([uuid1], "user-1");

    // Then
    expect(response).toEqual({ status: "failed" });
  });

  it("取得の1つでも失敗したら、全体を失敗とする(2回目以降を含む)", async () => {
    // Given
    const comm = makeDatabase({
      rounds: (index) => (index === 1 ? failed(0) : ok([])),
      target_faces: ok([face("face-1")]),
    });
    const server = makeDatabase({
      rounds: (index) => (index === 2 ? failed(500, { message: "x" }) : ok([])),
      target_faces: ok([]),
    });

    // When
    const first = await comm.createQueries().roundDetails(uuids(51), "user-1");
    const second = await server
      .createQueries()
      .roundDetails(uuids(120), "user-1");

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "failed" });
  });
});

describe("exportPage", () => {
  const specified: Omit<HistoryInput, "unit"> = {
    dateDirection: "asc",
    scoreDirection: "desc",
    format: "outdoor",
    bowType: "compound",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    distances: [{ distance: 70, targetFaceId: "face-1" }],
    distanceRow: { distance: 50, targetFaceId: null },
    teamId: "team-1",
    ownerIds: ["owner-1", "owner-2"],
  };
  // 単位によらない条件の引数。
  const commonArgs = {
    p_owner_ids: ["owner-1", "owner-2"],
    p_date_direction: "asc",
    p_score_direction: "desc",
    p_format: "outdoor",
    p_bow_type: "compound",
    p_date_from: "2026-05-01",
    p_date_to: "2026-05-31",
  };

  it("ラウンド単位は、rounds_exportを、共通の条件とラウンド構成と件数で呼ぶ", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });

    // When
    await database.createQueries().exportPage({
      userId: "user-1",
      input: { ...specified, unit: "round" },
      ids: null,
      size: 500,
    });

    // Then
    expect(database.rpcCalls).toEqual([
      {
        name: "rounds_export",
        args: {
          ...commonArgs,
          p_distances: [{ distance: 70, target_face_id: "face-1" }],
          p_ids: null,
          p_limit: 500,
        },
      },
    ]);
  });

  it("距離単位の表示中も、rounds_exportを、共通の条件だけで(ラウンド構成も距離の指定も送らずに)呼ぶ", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });

    // When
    await database.createQueries().exportPage({
      userId: "user-1",
      input: { ...specified, unit: "distance" },
      ids: null,
      size: 500,
    });

    // Then
    expect(database.rpcCalls).toEqual([
      {
        name: "rounds_export",
        args: { ...commonArgs, p_ids: null, p_limit: 500 },
      },
    ]);
  });

  it.each([
    ["初回はIDの組を指定せずに", null],
    ["続きは指定したIDを順のまま渡して", ["id-3", "id-1", "id-2"]],
  ])("%s呼ぶ", async (_, ids) => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });

    // When
    await database.createQueries().exportPage({
      userId: "user-1",
      input: DEFAULT_HISTORY_INPUT,
      ids,
      size: 500,
    });

    // Then
    expect(database.rpcCalls[0].args.p_ids).toEqual(ids);
  });

  it("応答の項目、距離、矢(射手の番号と名前を含む)を、値と順を保った出力の項目の形にし、IDを持つ", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: ok([]),
      exports: ok({
        ids: ["round-2", "round-1"],
        items: [
          [
            "round-2",
            "午後練習",
            "2026-11-20",
            "field",
            "barebow",
            [
              [
                1,
                true,
                50,
                3,
                12,
                "face-1",
                [
                  [2, 3, "6", 6, 1, "佐藤"],
                  [10, 1, "M", 0, 2, null],
                ],
              ],
              [2, false, null, 3, 12, "face-2", []],
            ],
          ],
          ["round-1", "", "2026-11-01", "outdoor", "recurve", []],
        ],
      }),
    });

    // When
    const response = await database.createQueries().exportPage({
      userId: "user-1",
      input: DEFAULT_HISTORY_INPUT,
      ids: null,
      size: 500,
    });

    // Then
    expect(response).toEqual({
      status: "ok",
      data: {
        ids: ["round-2", "round-1"],
        items: [
          {
            roundId: "round-2",
            name: "午後練習",
            roundDate: "2026-11-20",
            format: "field",
            bowType: "barebow",
            distances: [
              {
                number: 1,
                isMarked: true,
                distance: 50,
                arrowsPerEnd: 3,
                totalEnds: 12,
                targetFaceId: "face-1",
                shots: [
                  {
                    endNumber: 2,
                    shotNumber: 3,
                    scoreStr: "6",
                    scoreInt: 6,
                    shooterNumber: 1,
                    shooterName: "佐藤",
                  },
                  {
                    endNumber: 10,
                    shotNumber: 1,
                    scoreStr: "M",
                    scoreInt: 0,
                    shooterNumber: 2,
                    shooterName: null,
                  },
                ],
              },
              {
                number: 2,
                isMarked: false,
                distance: null,
                arrowsPerEnd: 3,
                totalEnds: 12,
                targetFaceId: "face-2",
                shots: [],
              },
            ],
          },
          {
            roundId: "round-1",
            name: "",
            roundDate: "2026-11-01",
            format: "outdoor",
            bowType: "recurve",
            distances: [],
          },
        ],
      },
    });
  });

  it("空の結果は、空のIDと項目にする", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: ok([]),
      exports: ok({ ids: [], items: [] }),
    });

    // When
    const response = await database.createQueries().exportPage({
      userId: "user-1",
      input: DEFAULT_HISTORY_INPUT,
      ids: null,
      size: 500,
    });

    // Then
    expect(response).toEqual({ status: "ok", data: { ids: [], items: [] } });
  });

  it.each([
    ["通信失敗", failed(0), "comm-failure"],
    [
      "認証の拒否",
      failed(401, { code: "PGRST301", message: "jwt" }),
      "auth-rejected",
    ],
    ["サーバーの失敗", failed(500, { message: "x" }), "failed"],
  ])("%sは、失敗の結果にして項目を返さない", async (_, failure, status) => {
    // Given
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: ok([]),
      exports: failure,
    });

    // When
    const response = await database.createQueries().exportPage({
      userId: "user-1",
      input: DEFAULT_HISTORY_INPUT,
      ids: null,
      size: 500,
    });

    // Then
    expect(response).toEqual({ status });
  });
});

describe("targetFaces", () => {
  it("全ての的を、ラウンドを取得せずに1回の問い合わせで得る", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: ok([face("face-1"), face("face-2")]),
    });

    // When
    const response = await database.createQueries().targetFaces();

    // Then
    expect(database.queries_of("rounds")).toEqual([]);
    expect(database.queries_of("target_faces")[0].filters).toBeUndefined();
    expect(dataOf(response)?.map((item) => item.id)).toEqual([
      "face-1",
      "face-2",
    ]);
  });

  it("通信失敗(status 0)はcomm-failure、エラー応答はfailedの種類で返す", async () => {
    // Given
    const comm = makeDatabase({ rounds: ok([]), target_faces: failed(0) });
    const server = makeDatabase({
      rounds: ok([]),
      target_faces: failed(500, { message: "x" }),
    });

    // When
    const first = await comm.createQueries().targetFaces();
    const second = await server.createQueries().targetFaces();

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "failed" });
  });
});

describe("roundsList", () => {
  const noFaces = ok(null);
  const faceId = "a1000000-0000-0000-0000-000000000001";
  const after = { v1: -9500, v2: 0, created_at: "t", id: "round-9" };
  // 全項目を指定した条件。ラウンド構成と距離の指定の両方を持つ。
  const specified: HistoryInput = {
    unit: "round",
    dateDirection: "asc",
    scoreDirection: "desc",
    format: "indoor",
    bowType: "compound",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    distances: [
      { distance: 50, targetFaceId: faceId },
      { distance: 30, targetFaceId: null },
    ],
    distanceRow: { distance: 70, targetFaceId: faceId },
    teamId: null,
    ownerIds: [],
  };
  const commonArgs = {
    p_owner_ids: ["user-1"],
    p_date_direction: "asc",
    p_score_direction: "desc",
    p_format: "indoor",
    p_bow_type: "compound",
    p_date_from: "2026-05-01",
    p_date_to: "2026-05-31",
    p_after: after,
    p_limit: 50,
  };

  it("ラウンド単位は、rounds_listを、共通の条件、射つ順のラウンド構成、続きの位置、50件で1回呼び、距離の指定は送らない", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database
      .createQueries()
      .roundsList({ userId: "user-1", input: specified, after });

    // Then
    expect(database.queries).toHaveLength(0);
    expect(database.rpcCalls).toEqual([
      {
        name: "rounds_list",
        args: {
          ...commonArgs,
          p_distances: [
            { distance: 50, target_face_id: faceId },
            { distance: 30, target_face_id: null },
          ],
        },
      },
    ]);
  });

  it("距離単位は、distances_listを、共通の条件、距離の指定、続きの位置、50件で1回呼び、ラウンド構成は送らない", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList({
      userId: "user-1",
      input: { ...specified, unit: "distance" },
      after,
    });

    // Then
    expect(database.rpcCalls).toEqual([
      {
        name: "distances_list",
        args: {
          ...commonArgs,
          p_distance: { distance: 70, target_face_id: faceId },
        },
      },
    ]);
  });

  it.each(["round", "distance"] as const)(
    "単位が%sで期間・ラウンド構成・距離の指定が無ければ、それらの引数を含めず、指定なしの種別・弓種・得点の向きと先頭のページの位置はnullで渡す",
    async (unit) => {
      // Given
      const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

      // When
      await database.createQueries().roundsList({
        ...listRequest,
        input: { ...DEFAULT_HISTORY_INPUT, unit },
      });

      // Then
      expect(database.rpcCalls[0]?.args).toEqual({
        p_owner_ids: ["user-1"],
        p_date_direction: "desc",
        p_score_direction: null,
        p_format: null,
        p_bow_type: null,
        p_after: null,
        p_limit: 50,
      });
    },
  );

  it.each([
    ["開始日だけ", { dateFrom: "2026-05-01" }, { p_date_from: "2026-05-01" }],
    ["終了日だけ", { dateTo: "2026-05-31" }, { p_date_to: "2026-05-31" }],
  ])(
    "%sの指定なら、その引数だけを追加して送る",
    async (_name, range, expected) => {
      // Given
      const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

      // When
      await database.createQueries().roundsList({
        ...listRequest,
        input: { ...DEFAULT_HISTORY_INPUT, ...range },
      });

      // Then
      const args = database.rpcCalls[0]?.args ?? {};
      expect(args).toMatchObject(expected);
      expect(
        Object.keys(args).filter((key) => /^p_date_(from|to)$/.test(key)),
      ).toEqual(Object.keys(expected));
    },
  );

  it("チームを選んでいれば、選んだ利用者をp_owner_idsにそのままの並びで送る", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList({
      ...listRequest,
      input: {
        ...DEFAULT_HISTORY_INPUT,
        teamId: "team-1",
        ownerIds: ["owner-2", "owner-1"],
      },
    });

    // Then
    expect(database.rpcCalls[0]?.args.p_owner_ids).toEqual([
      "owner-2",
      "owner-1",
    ]);
  });

  it("ラウンド単位の応答の行と続きの位置を、そのままページにして返す", async () => {
    // Given
    const rounds = [
      {
        id: "round-1",
        name: "午前練習",
        date: "2026-09-15",
        format: "outdoor",
        bow_type: "recurve",
        total: 640,
        distances: [{ distance: 70, is_marked: true, total: 640 }],
      },
    ];
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      rounds_list: ok({ rounds, after }),
    });

    // When
    const response = await database.createQueries().roundsList(listRequest);

    // Then
    expect(response).toEqual({ status: "ok", data: { rounds, after } });
  });

  it("距離単位の応答の行と続きの位置を、そのままページにして返す", async () => {
    // Given
    const distances = [
      {
        id: "d-1",
        round_id: "round-1",
        name: "午前練習",
        date: "2026-09-15",
        format: "outdoor",
        bow_type: "recurve",
        distance: 50,
        is_marked: true,
        total: 300,
      },
    ];
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      distances_list: ok({ distances, after: null }),
    });

    // When
    const response = await database.createQueries().roundsList({
      ...listRequest,
      input: { ...DEFAULT_HISTORY_INPUT, unit: "distance" },
    });

    // Then
    expect(response).toEqual({
      status: "ok",
      data: { distances, after: null },
    });
  });

  it.each(["rounds_list", "distances_list"] as const)(
    "%sの通信失敗(status 0)はcomm-failure、エラー応答はfailedの種類で返し、どちらも再試行せず1回だけ呼ぶ",
    async (name) => {
      // Given
      const input = {
        ...DEFAULT_HISTORY_INPUT,
        unit: name === "rounds_list" ? "round" : "distance",
      } as const;
      const comm = makeDatabase({
        rounds: ok([]),
        target_faces: noFaces,
        [name]: failed(0),
      });
      const errored = makeDatabase({
        rounds: ok([]),
        target_faces: noFaces,
        [name]: failed(500, { message: "x" }),
      });

      // When
      const first = await comm
        .createQueries()
        .roundsList({ ...listRequest, input });
      const second = await errored
        .createQueries()
        .roundsList({ ...listRequest, input });

      // Then
      expect(first).toEqual({ status: "comm-failure" });
      expect(second).toEqual({ status: "failed" });
      expect(comm.rpcCalls).toHaveLength(1);
      expect(errored.rpcCalls).toHaveLength(1);
    },
  );
});

describe("historyPeople", () => {
  const noFaces = ok(null);

  it("チームとメンバーの名前をteamsへの1回の問い合わせで得て、渡した利用者を自分にした選択肢にする", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      teams: ok([
        {
          id: "team-1",
          name: "朝練",
          team_members: [{ user_id: "user-1", users: { name: "佐藤" } }],
        },
      ]),
    });

    // When
    const response = await database.createQueries().historyPeople("user-1");

    // Then
    expect(database.queries).toEqual([
      {
        table: "teams",
        columns: "id, name, team_members(user_id, users(name))",
      },
    ]);
    expect(database.rpcCalls).toEqual([]);
    expect(response).toEqual({
      status: "ok",
      data: {
        selfId: "user-1",
        teams: [
          {
            id: "team-1",
            name: "朝練",
            members: [{ id: "user-1", name: "佐藤" }],
          },
        ],
      },
    });
  });

  it.each([
    ["通信失敗(status 0)", failed(0), "comm-failure"],
    [
      "認証の拒否",
      failed(401, { code: "PGRST301", message: "jwt" }),
      "auth-rejected",
    ],
    ["サーバーの失敗", failed(500, { message: "x" }), "failed"],
  ])("%sは、失敗の結果にする", async (_, failure, status) => {
    // Given
    const database = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      teams: failure,
    });

    // When
    const response = await database.createQueries().historyPeople("user-1");

    // Then
    expect(response).toEqual({ status });
  });
});

describe("presets", () => {
  const noFaces = ok(null);
  const presetRow = {
    id: "preset-1",
    name: "70m",
    format: "outdoor",
    bow_type: "recurve",
    owner_id: "user-1",
    created_at: "2026-09-01T00:00:00Z",
    preset_distances: [
      {
        id: "pd-1",
        position_key: "1-1",
        distance: 70,
        is_marked: true,
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id: "face-1",
        target_faces: { size: 122, target_face_spots: [] },
      },
    ],
  };

  it("自分の個人プリセットと公式プリセットだけを要求する1回の問い合わせを発行する", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      preset_rounds: ok([]),
    });

    // When
    await database.createQueries().presets("user-1");

    // Then
    expect(database.queries).toEqual([
      {
        table: "preset_rounds",
        columns: ROUND_PRESET_SELECT,
        filters: [
          { op: "or", expression: "owner_id.is.null,owner_id.eq.user-1" },
        ],
      },
    ]);
  });

  it("応答の行を、列名のまま、入れ子の距離と的を含めて返す", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      preset_rounds: ok([presetRow]),
    });

    // When
    const response = await database.createQueries().presets("user-1");

    // Then
    expect(response).toEqual({ status: "ok", data: [presetRow] });
  });

  it("通信失敗(status 0)はcomm-failure、エラー応答はfailedの種類で返す", async () => {
    // Given
    const comm = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      preset_rounds: failed(0),
    });
    const errored = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      preset_rounds: failed(500, { message: "x" }),
    });

    // When
    const first = await comm.createQueries().presets("user-1");
    const second = await errored.createQueries().presets("user-1");

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "failed" });
  });
});
