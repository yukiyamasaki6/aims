import { describe, expect, it } from "vitest";
import type {
  DatabaseGateway,
  DbResponse,
} from "@/lib/supabase/contract/database";
import {
  DEFAULT_HISTORY_CONDITION,
  type HistoryCondition,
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
  condition: DEFAULT_HISTORY_CONDITION,
  after: null,
  size: 10,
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
  sync_generation?: DbResponse;
  rounds_list?: DbResponse;
  distances_list?: DbResponse;
  // 出力の関数(rounds_export、distances_export)の応答。
  exports?: DbResponse;
  teams?: DbResponse;
  users?: DbResponse;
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
        sync_generation: responses.sync_generation ?? ok(null),
        preset_rounds: responses.preset_rounds ?? ok(null),
        teams: responses.teams ?? ok([]),
        users: responses.users ?? ok(null),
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
      if (name === "rounds_export" || name === "distances_export") {
        rpcCalls.push({ name, args: args as Record<string, unknown> });
        return (responses.exports ?? ok({ ids: [], items: [] })) as never;
      }
      if (name !== "rounds_list" && name !== "distances_list")
        throw new Error("取得は履歴と出力以外のRPCを使わない");
      rpcCalls.push({ name, args: args as Record<string, unknown> });
      // 応答の型は呼び出しごとの生成型で、ここでは値だけを返す。
      if (name === "distances_list") {
        return (responses.distances_list ??
          ok({ distances: [], has_more: false })) as never;
      }
      return (responses.rounds_list ??
        ok({ rounds: [], has_more: false })) as never;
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
  revision: 3,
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
      revision: 4,
      disabled_at: null,
      shots: [{ ...shotA, revision: 5, disabled_at: null }],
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
    // 論理削除された距離・記録は、revisionの判定に使うため取得する。
    expect(database.queries).toEqual([
      {
        table: "rounds",
        columns:
          "id, name, date, format, bow_type, status, revision, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, revision, disabled_at, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number, revision, disabled_at))",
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
          shots: [{ ...shotA, revision: 8, disabled_at: disabledAt }],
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

  it("ラウンドがnullならnot-foundにする", async () => {
    // Given
    const missing = makeDatabase({ rounds: ok(null), target_faces: ok([]) });

    // When
    const notFound = await missing.createQueries().roundDetail("r", "user-1");

    // Then
    expect(notFound).toEqual({ status: "not-found" });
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
    "id, name, date, format, bow_type, status, revision, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, revision, disabled_at, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number, revision, disabled_at))";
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

  it("複数の取得の行を1つにまとめ、同じIDはrevisionが大きい行を使う", async () => {
    // Given
    const dup = uuidAt(51);
    const database = makeDatabase({
      rounds: (index) =>
        index === 0
          ? ok([
              { ...round, id: uuidAt(1), status: "in_progress" },
              { ...round, id: dup, revision: 3 },
            ])
          : ok([{ ...round, id: dup, revision: 9 }]),
      target_faces: ok([]),
    });

    // When
    const response = await database
      .createQueries()
      .roundDetails(uuids(51), "user-1");

    // Then
    expect(dataOf(response)?.rounds.map((r) => [r.id, r.revision])).toEqual([
      [uuidAt(1), 3],
      [dup, 9],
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
  const specified: Omit<HistoryCondition, "unit"> = {
    dateDirection: "asc",
    scoreDirection: "desc",
    format: "outdoor",
    bowType: "compound",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    scoreMin: 0,
    scoreMax: 600,
    distances: [{ distance: 70, arrowsPerEnd: 6, targetFaceId: "face-1" }],
    distanceRow: { distance: 50, arrowsPerEnd: null, targetFaceId: null },
    teamId: "team-1",
    ownerIds: ["owner-1", "owner-2"],
  };
  const { unit: _unit, ...unspecified } = DEFAULT_HISTORY_CONDITION;

  // 一覧と出力で同じになるはずの、条件の引数。
  const conditionArgs = (args: Record<string, unknown>) => {
    const { p_after_id, p_ids, p_limit, ...rest } = args;
    return rest;
  };

  it.each([
    ["round", "rounds_export", "指定あり", specified],
    ["round", "rounds_export", "指定なし", unspecified],
    ["distance", "distances_export", "指定あり", specified],
    ["distance", "distances_export", "指定なし", unspecified],
  ] as const)(
    "%s単位は%sを、一覧と同じ条件の引数と件数で、続きの起点を渡さずに呼ぶ(条件の%s)",
    async (unit, name, _, filters) => {
      // Given
      const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });
      const queries = database.createQueries();
      const condition: HistoryCondition = { ...filters, unit };
      await queries.roundsList({
        userId: "user-1",
        condition,
        after: null,
        size: 10,
      });

      // When
      await queries.exportPage({
        userId: "user-1",
        condition,
        ids: null,
        size: 500,
      });

      // Then
      const [listed, exported] = database.rpcCalls;
      expect(database.rpcCalls).toHaveLength(2);
      expect(exported.name).toBe(name);
      expect(conditionArgs(exported.args)).toEqual(conditionArgs(listed.args));
      expect(exported.args).not.toHaveProperty("p_after_id");
      expect(exported.args.p_limit).toBe(500);
      expect("p_distance" in exported.args).toBe(
        unit === "distance" && filters.distanceRow !== null,
      );
    },
  );

  it.each([
    ["初回はIDの組を指定せずに", null],
    ["続きは指定したIDを順のまま渡して", ["id-3", "id-1", "id-2"]],
  ])("%s呼ぶ", async (_, ids) => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });

    // When
    await database.createQueries().exportPage({
      userId: "user-1",
      condition: DEFAULT_HISTORY_CONDITION,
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
      condition: DEFAULT_HISTORY_CONDITION,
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
      condition: DEFAULT_HISTORY_CONDITION,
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
      condition: DEFAULT_HISTORY_CONDITION,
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
  const condition: HistoryCondition = {
    unit: "round",
    dateDirection: "asc",
    scoreDirection: "desc",
    format: "indoor",
    bowType: "compound",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    scoreMin: 0,
    scoreMax: 600,
    distances: [],
    distanceRow: null,
    teamId: null,
    ownerIds: [],
  };
  const request = { userId: "user-1", condition, after: "round-9", size: 25 };

  it("条件(日付の向き・得点の向き・種別・弓種・期間・得点の範囲)、続きの起点、件数を、履歴の関数(rounds_list)の引数に写して1回呼ぶ", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList(request);

    // Then
    expect(database.queries).toHaveLength(0);
    expect(database.rpcCalls).toEqual([
      {
        name: "rounds_list",
        args: {
          p_date_direction: "asc",
          p_score_direction: "desc",
          p_format: "indoor",
          p_bow_type: "compound",
          p_after_id: "round-9",
          p_limit: 25,
          p_date_from: "2026-05-01",
          p_date_to: "2026-05-31",
          p_score_min: 0,
          p_score_max: 600,
          p_owner_ids: ["user-1"],
        },
      },
    ]);
  });

  it("期間・得点の範囲・距離の構成の指定が全くなければ、それらの引数を含めず、所有者の引数を足して呼ぶ", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList(listRequest);

    // Then
    expect(Object.keys(database.rpcCalls[0]?.args ?? {}).sort()).toEqual([
      "p_after_id",
      "p_bow_type",
      "p_date_direction",
      "p_format",
      "p_limit",
      "p_owner_ids",
      "p_score_direction",
    ]);
  });

  it.each([
    ["開始日だけ", { dateFrom: "2026-05-01" }, { p_date_from: "2026-05-01" }],
    ["終了日だけ", { dateTo: "2026-05-31" }, { p_date_to: "2026-05-31" }],
    ["下限だけ(0を含む)", { scoreMin: 0 }, { p_score_min: 0 }],
    ["上限だけ", { scoreMax: 600 }, { p_score_max: 600 }],
  ])(
    "%sの指定なら、その引数だけを追加して送る",
    async (_name, range, expected) => {
      // Given
      const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

      // When
      await database.createQueries().roundsList({
        ...listRequest,
        condition: { ...listRequest.condition, ...range },
      });

      // Then
      const args = database.rpcCalls[0]?.args ?? {};
      expect(args).toMatchObject(expected);
      expect(
        Object.keys(args).filter((key) =>
          /^p_(date_(from|to)|score_(min|max))$/.test(key),
        ),
      ).toEqual(Object.keys(expected));
    },
  );

  it("距離の構成が1行以上なら、p_distancesに射つ順の行を、他の引数と一緒に1回のrpcで送る", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });
    const distances = [
      {
        distance: 50,
        arrowsPerEnd: 6,
        targetFaceId: "a1000000-0000-0000-0000-000000000001",
      },
      {
        distance: 30,
        arrowsPerEnd: null,
        targetFaceId: null,
      },
    ];

    // When
    await database.createQueries().roundsList({
      ...listRequest,
      condition: { ...listRequest.condition, distances },
    });

    // Then
    expect(database.rpcCalls).toHaveLength(1);
    expect(database.rpcCalls[0]?.args).toMatchObject({
      p_date_direction: listRequest.condition.dateDirection,
      p_distances: [
        {
          distance: 50,
          arrows_per_end: 6,
          target_face_id: "a1000000-0000-0000-0000-000000000001",
        },
        {
          distance: 30,
          arrows_per_end: null,
          target_face_id: null,
        },
      ],
    });
  });

  it("距離の構成が空の配列なら、p_distancesを含めない", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList({
      ...listRequest,
      condition: { ...listRequest.condition, distances: [] },
    });

    // Then
    expect(database.rpcCalls[0]?.args).not.toHaveProperty("p_distances");
  });

  it("期間・得点の範囲と距離の構成を両方指定したら、10個の引数とp_distancesを共存させて送る", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });
    const distances = [
      {
        distance: 70,
        arrowsPerEnd: null,
        targetFaceId: null,
      },
    ];

    // When
    await database.createQueries().roundsList({
      ...request,
      condition: { ...request.condition, distances },
    });

    // Then
    expect(Object.keys(database.rpcCalls[0]?.args ?? {}).sort()).toEqual([
      "p_after_id",
      "p_bow_type",
      "p_date_direction",
      "p_date_from",
      "p_date_to",
      "p_distances",
      "p_format",
      "p_limit",
      "p_owner_ids",
      "p_score_direction",
      "p_score_max",
      "p_score_min",
    ]);
  });

  it("種別・弓種の指定なしと先頭のページの起点なしは、nullで渡す", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList(listRequest);

    // Then
    expect(database.rpcCalls[0]?.args).toMatchObject({
      p_format: null,
      p_bow_type: null,
      p_after_id: null,
    });
  });

  it("得点の向きの指定なしはnullで、日付の向きはその値で渡す", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList(listRequest);

    // Then
    expect(database.rpcCalls[0]?.args).toMatchObject({
      p_date_direction: "desc",
      p_score_direction: null,
    });
  });

  it("応答の行と続きの有無(has_more)を、ページ(行と続きの有無)にして返す", async () => {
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
      rounds_list: ok({ rounds, has_more: true }),
    });

    // When
    const response = await database.createQueries().roundsList(listRequest);

    // Then
    expect(response).toEqual({
      status: "ok",
      data: { rounds, hasMore: true },
    });
  });

  it("通信失敗(status 0)はcomm-failure、エラー応答はfailedの種類で返す", async () => {
    // Given
    const comm = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      rounds_list: failed(0),
    });
    const errored = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      rounds_list: failed(500, { message: "x" }),
    });

    // When
    const first = await comm.createQueries().roundsList(listRequest);
    const second = await errored.createQueries().roundsList(listRequest);

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "failed" });
  });

  it("失敗しても自動で再試行せず、1回だけ呼ぶ", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      rounds_list: failed(500, { message: "x" }),
    });

    // When
    await database.createQueries().roundsList(listRequest);

    // Then
    expect(database.rpcCalls).toHaveLength(1);
  });
});

describe("roundsList: 距離単位", () => {
  const noFaces = ok(null);
  const rowArg = {
    distance: 50,
    arrows_per_end: 6,
    target_face_id: "a1000000-0000-0000-0000-000000000001",
  };
  const distanceRow = {
    distance: 50,
    arrowsPerEnd: 6,
    targetFaceId: "a1000000-0000-0000-0000-000000000001",
  };
  const distanceCondition: HistoryCondition = {
    unit: "distance",
    dateDirection: "asc",
    scoreDirection: "desc",
    format: "indoor",
    bowType: "compound",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    scoreMin: 0,
    scoreMax: 600,
    distances: [],
    distanceRow: null,
    teamId: null,
    ownerIds: [],
  };
  const request = {
    userId: "user-1",
    condition: distanceCondition,
    after: "d-9",
    size: 25,
  };

  it("単位が距離なら、distances_listを1回のrpcで呼び、rounds_listは呼ばず、他の条件と続きの起点(距離のID)と件数を、rounds_listと同じ名前で写す", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList(request);

    // Then
    expect(database.queries).toHaveLength(0);
    expect(database.rpcCalls).toEqual([
      {
        name: "distances_list",
        args: {
          p_date_direction: "asc",
          p_score_direction: "desc",
          p_format: "indoor",
          p_bow_type: "compound",
          p_after_id: "d-9",
          p_limit: 25,
          p_date_from: "2026-05-01",
          p_date_to: "2026-05-31",
          p_score_min: 0,
          p_score_max: 600,
          p_owner_ids: ["user-1"],
        },
      },
    ]);
  });

  it("得点の向きの指定なしはnullで、日付の向きはその値で渡す", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList({
      ...request,
      condition: {
        ...distanceCondition,
        dateDirection: "asc",
        scoreDirection: null,
      },
    });

    // Then
    expect(database.rpcCalls[0]).toMatchObject({
      name: "distances_list",
      args: { p_date_direction: "asc", p_score_direction: null },
    });
  });

  it("距離の行が指定ありなら、p_distanceに距離・射数/エンド・的の3鍵だけの1つのオブジェクトで送る", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList({
      ...request,
      condition: { ...distanceCondition, distanceRow },
    });

    // Then
    expect(database.rpcCalls[0]?.args?.p_distance).toStrictEqual(rowArg);
  });

  it("距離の行が指定なしなら、p_distanceを含めない", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList(request);

    // Then
    expect(database.rpcCalls[0]?.args).not.toHaveProperty("p_distance");
  });

  it("距離の構成と距離の行の両方があれば、p_distancesとp_distanceを共存させて送る", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });
    const distances = [{ ...distanceRow, distance: 30 }];

    // When
    await database.createQueries().roundsList({
      ...request,
      condition: { ...distanceCondition, distances, distanceRow },
    });

    // Then
    expect(database.rpcCalls[0]?.args).toMatchObject({
      p_distances: [{ ...rowArg, distance: 30 }],
      p_distance: rowArg,
    });
  });

  it("単位がラウンドなら、距離の行が条件に残っていても、rounds_listの引数に含めず、distances_listを呼ばない", async () => {
    // Given
    const database = makeDatabase({ rounds: ok([]), target_faces: noFaces });

    // When
    await database.createQueries().roundsList({
      ...request,
      condition: { ...distanceCondition, unit: "round", distanceRow },
    });

    // Then
    expect(database.rpcCalls).toHaveLength(1);
    expect(database.rpcCalls[0]?.name).toBe("rounds_list");
    expect(database.rpcCalls[0]?.args).not.toHaveProperty("p_distance");
  });

  it("応答の距離の行と続きの有無(has_more)を、ページにして返す", async () => {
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
      distances_list: ok({ distances, has_more: false }),
    });

    // When
    const response = await database.createQueries().roundsList(request);

    // Then
    expect(response).toEqual({
      status: "ok",
      data: { distances, hasMore: false },
    });
  });

  it("通信失敗(status 0)はcomm-failure、エラー応答はfailedの種類で返し、どちらも再試行せず1回だけ呼ぶ", async () => {
    // Given
    const comm = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      distances_list: failed(0),
    });
    const errored = makeDatabase({
      rounds: ok([]),
      target_faces: noFaces,
      distances_list: failed(500, { message: "x" }),
    });

    // When
    const first = await comm.createQueries().roundsList(request);
    const second = await errored.createQueries().roundsList(request);

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "failed" });
    expect(comm.rpcCalls).toHaveLength(1);
    expect(errored.rpcCalls).toHaveLength(1);
  });
});

describe("利用者の指定", () => {
  // 一覧と出力の、単位ごとの呼び出し。
  const calls = [
    ["rounds_list", "round", "roundsList"],
    ["distances_list", "distance", "roundsList"],
    ["rounds_export", "round", "exportPage"],
    ["distances_export", "distance", "exportPage"],
  ] as const;

  async function argsOf(
    unit: HistoryCondition["unit"],
    method: "roundsList" | "exportPage",
    owners: { teamId: string | null; ownerIds: string[] },
  ) {
    const database = makeDatabase({ rounds: ok([]), target_faces: ok([]) });
    const queries = database.createQueries();
    const condition = { ...DEFAULT_HISTORY_CONDITION, unit, ...owners };
    if (method === "roundsList") {
      await queries.roundsList({
        userId: "user-1",
        condition,
        after: null,
        size: 10,
      });
    } else {
      await queries.exportPage({
        userId: "user-1",
        condition,
        ids: null,
        size: 500,
      });
    }
    return database.rpcCalls[0];
  }

  it.each(calls)(
    "%sは、チームを選んでいれば、選んだ利用者をp_owner_idsにそのままの並びで送る",
    async (name, unit, method) => {
      // Given
      const owners = ["owner-2", "owner-1"];

      // When
      const call = await argsOf(unit, method, {
        teamId: "team-1",
        ownerIds: owners,
      });

      // Then
      expect(call.name).toBe(name);
      expect(call.args.p_owner_ids).toEqual(owners);
      expect(call.args).not.toHaveProperty("p_team_id");
    },
  );

  it.each(calls)(
    "%sは、チームが指定なしなら、渡した利用者のIDだけをp_owner_idsに送る",
    async (name, unit, method) => {
      // Given

      // When
      const call = await argsOf(unit, method, { teamId: null, ownerIds: [] });

      // Then
      expect(call.name).toBe(name);
      expect(call.args.p_owner_ids).toEqual(["user-1"]);
    },
  );
});

describe("historyPeople", () => {
  const noFaces = ok(null);

  it("チームとメンバーの名前をteamsへの1回の問い合わせで、自分のユーザー名をusersへの問い合わせで得て、渡した利用者を自分にした選択肢にする", async () => {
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
      users: ok({ name: "佐藤" }),
    });

    // When
    const response = await database.createQueries().historyPeople("user-1");

    // Then
    expect(database.queries).toEqual([
      {
        table: "teams",
        columns: "id, name, team_members(user_id, users(name))",
      },
      {
        table: "users",
        columns: "name",
        filters: [{ op: "eq", column: "id", value: "user-1" }],
        single: "maybe",
      },
    ]);
    expect(database.rpcCalls).toEqual([]);
    expect(response).toEqual({
      status: "ok",
      data: {
        selfId: "user-1",
        selfName: "佐藤",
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

  it("自分のユーザー名が未設定なら、名前をnullにする", async () => {
    // Given
    const database = makeDatabase({
      rounds: ok(null),
      target_faces: noFaces,
      users: ok({ name: null }),
    });

    // When
    const response = await database.createQueries().historyPeople("user-1");

    // Then
    expect(response).toEqual({
      status: "ok",
      data: { selfId: "user-1", selfName: null, teams: [] },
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

describe("syncGeneration", () => {
  const generation = "11111111-1111-4111-8111-111111111111";
  const querying = (response: DbResponse) =>
    makeDatabase({
      rounds: ok([]),
      target_faces: ok([]),
      sync_generation: response,
    });

  it("同期の世代の行があればその世代を、行が無ければnullを返し、ラウンドは問い合わせない", async () => {
    // Given
    const placed = querying(ok({ generation }));
    const empty = querying(ok(null));

    // When
    const first = await placed.createQueries().syncGeneration();
    const second = await empty.createQueries().syncGeneration();

    // Then
    expect(first).toEqual({ status: "ok", data: generation });
    expect(second).toEqual({ status: "ok", data: null });
    expect(placed.queries.map((query) => query.table)).toEqual([
      "sync_generation",
    ]);
  });

  it("通信の失敗と、表がまだ無いなどのエラー応答は、行が無いことと区別して失敗で返す", async () => {
    // Given
    const comm = querying(failed(0));
    // migrationの適用の前の応答。
    const missingTable = querying(failed(404, { message: "not found" }));

    // When
    const first = await comm.createQueries().syncGeneration();
    const second = await missingTable.createQueries().syncGeneration();

    // Then
    expect(first).toEqual({ status: "comm-failure" });
    expect(second).toEqual({ status: "failed" });
  });
});
