import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/database-types";
import { createDatabase } from ".";

type Call = [method: string, args: unknown[]];

// 接続は外部SDKの境界のため、呼ばれたメソッドを順に記録し、awaitされたら応答を返す偽のビルダーで模す。
// 関数の呼び出し(rpc)も同じビルダーを返す(集合を返す関数は、続けて列と絞りを組み立てる)。
function fakeClient(response: unknown) {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_, method) {
        if (method === "then") {
          return (resolve: (value: unknown) => void) => resolve(response);
        }
        return (...args: unknown[]) => {
          calls.push([String(method), args]);
          return builder;
        };
      },
    },
  );
  const rpc = vi.fn((...args: unknown[]) => {
    calls.push(["rpc", args]);
    return builder;
  });
  const client = {
    from: (table: string) => {
      calls.push(["from", [table]]);
      return builder;
    },
    rpc,
  } as unknown as SupabaseClient<Database>;
  return { client, calls, rpc };
}

// 実際のクライアントに、渡したfetchを使わせる。
function realClient(fetchMock: (url: unknown, init?: RequestInit) => unknown) {
  return createClient<Database>("https://example.supabase.co", "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchMock as unknown as typeof fetch },
  });
}

const ok = { data: [{ id: "a" }], error: null, status: 200 };

type GetClient = () => SupabaseClient<Database>;

// 5つの操作を、それぞれの持ち主の接続で1回呼ぶ。
const OPERATIONS: [name: string, call: (getClient: GetClient) => unknown][] = [
  [
    "select",
    (getClient) =>
      createDatabase<"rounds">(getClient).select({
        table: "rounds",
        columns: "*",
      }),
  ],
  [
    "selectRpc",
    (getClient) =>
      createDatabase<"rounds">(getClient).selectRpc(
        "owned_rounds",
        {},
        { columns: "id" },
      ),
  ],
  [
    "update",
    (getClient) =>
      createDatabase<"profile">(getClient).update({
        table: "users",
        values: { name: "佐藤" },
        filters: [{ op: "eq", column: "id", value: "u1" }],
      }),
  ],
  [
    "delete",
    (getClient) =>
      createDatabase<"rounds">(getClient).delete({
        table: "preset_rounds",
        filters: [{ op: "eq", column: "id", value: "p1" }],
      }),
  ],
  [
    "rpc",
    (getClient) =>
      createDatabase<"rounds">(getClient).rpc("leave_round", {
        p_round_id: "r-1",
      }),
  ],
];

afterEach(() => {
  vi.useRealTimers();
});

describe("全ての操作", () => {
  it.each(OPERATIONS)(
    "%sは、応答を、データ・エラーの符号と文言・HTTPの状態だけの平らな形で返す",
    async (_name, call) => {
      // Given
      const { client } = fakeClient({
        data: null,
        error: { code: "42501", message: "forbidden", details: "x", hint: "y" },
        status: 403,
      });

      // When
      const response = await call(() => client);

      // Then
      expect(response).toEqual({
        data: null,
        error: { code: "42501", message: "forbidden" },
        status: 403,
      });
    },
  );

  it.each(OPERATIONS)(
    "%sは、呼ぶたびに接続を得て、接続を得られないときは投げる",
    async (_name, call) => {
      // Given
      const { client } = fakeClient({ data: null, error: null, status: 200 });
      const getClient = vi.fn(() => client);

      // When
      await call(getClient);
      await call(getClient);
      const failing = call(() => {
        throw new Error("環境変数が無い");
      });

      // Then
      expect(getClient).toHaveBeenCalledTimes(2);
      await expect(failing).rejects.toThrow("環境変数が無い");
    },
  );

  it.each([
    ["select", 4],
    ["selectRpc", 4],
    ["update", 1],
    ["delete", 1],
    ["rpc", 1],
  ] as const)(
    "%sの通信が失敗すると、投げずにstatus 0の応答にする。送るのは%i回(読み取りはライブラリが再試行し、書き込みは再試行しない)",
    async (name, times) => {
      // Given
      vi.useFakeTimers();
      const fetchMock = vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      });
      const client = realClient(fetchMock);
      const call = OPERATIONS.find(([operation]) => operation === name)?.[1];

      // When
      const pending = call?.(() => client) as Promise<{ status: number }>;
      await vi.runAllTimersAsync();
      const response = await pending;

      // Then
      expect(fetchMock).toHaveBeenCalledTimes(times);
      expect(response.status).toBe(0);
    },
  );
});

describe("select", () => {
  it("表・列・フィルタ・並びの順に問い合わせを組み立てる", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createDatabase<"rounds">(() => client);

    // When
    const response = await database.select({
      table: "rounds",
      columns: "id, name",
      filters: [
        { op: "eq", column: "id", value: "r-1" },
        { op: "neq", column: "status", value: "in_progress" },
        { op: "is", column: "disabled_at", value: null },
        { op: "or", expression: "a.eq.1,b.eq.2" },
      ],
      orders: [
        { column: "position_key", referencedTable: "distances" },
        { column: "id" },
      ],
    });

    // Then
    expect(calls).toEqual([
      ["from", ["rounds"]],
      ["select", ["id, name"]],
      ["eq", ["id", "r-1"]],
      ["neq", ["status", "in_progress"]],
      ["is", ["disabled_at", null]],
      ["or", ["a.eq.1,b.eq.2"]],
      ["order", ["position_key", { referencedTable: "distances" }]],
      ["order", ["id"]],
    ]);
    expect(response).toEqual(ok);
  });

  it("埋め込んだ表の列の条件は、表の道筋を付けた列で絞る", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createDatabase<"rounds">(() => client);

    // When
    await database.select({
      table: "rounds",
      columns: "id, round_owners!inner(user_id), distances(disabled_at)",
      filters: [
        {
          op: "eq",
          column: "user_id",
          referencedTable: "round_owners",
          value: "user-1",
        },
        {
          op: "is",
          column: "disabled_at",
          referencedTable: "distances",
          value: null,
        },
      ],
    });

    // Then
    expect(calls).toContainEqual(["eq", ["round_owners.user_id", "user-1"]]);
    expect(calls).toContainEqual(["is", ["distances.disabled_at", null]]);
  });

  it("1行を返す指定では、並びの後に最大1行の指定を付ける", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createDatabase<"rounds">(() => client);

    // When
    await database.select({
      table: "rounds",
      columns: "*",
      orders: [{ column: "id" }],
      single: "maybe",
    });

    // Then
    expect(calls.map(([method]) => method)).toEqual([
      "from",
      "select",
      "order",
      "maybeSingle",
    ]);
  });
});

describe("selectRpc", () => {
  it("関数をGETで呼び、列・フィルタ・並びの順に組み立てる", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createDatabase<"rounds">(() => client);

    // When
    const response = await database.selectRpc(
      "owned_rounds",
      { p_ids: ["a", "b"] },
      {
        columns: "id, name",
        filters: [
          { op: "is", column: "disabled_at", value: null },
          { op: "neq", column: "status", value: "in_progress" },
          { op: "or", expression: "a.eq.1,b.eq.2" },
          {
            op: "eq",
            column: "user_id",
            referencedTable: "round_owners",
            value: "user-1",
          },
        ],
        orders: [
          { column: "position_key", referencedTable: "distances" },
          { column: "id" },
        ],
      },
    );

    // Then
    expect(calls).toEqual([
      ["rpc", ["owned_rounds", { p_ids: ["a", "b"] }, { get: true }]],
      ["select", ["id, name"]],
      ["is", ["disabled_at", null]],
      ["neq", ["status", "in_progress"]],
      ["or", ["a.eq.1,b.eq.2"]],
      ["eq", ["round_owners.user_id", "user-1"]],
      ["order", ["position_key", { referencedTable: "distances" }]],
      ["order", ["id"]],
    ]);
    expect(response).toEqual(ok);
  });

  it("実際の接続では、p_idsの有無がURLの引数になるGETを送る", async () => {
    // Given
    const fetchMock = vi.fn(
      async (_url: unknown, _init?: RequestInit) =>
        new Response("[]", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const database = createDatabase<"rounds">(() => realClient(fetchMock));

    // When
    await database.selectRpc("owned_rounds", {}, { columns: "id" });
    await database.selectRpc(
      "owned_rounds",
      { p_ids: ["a", "b"] },
      { columns: "id" },
    );

    // Then
    const sent = fetchMock.mock.calls.map(([url, init]) => {
      const parsed = new URL(String(url));
      return [init?.method, parsed.pathname, parsed.searchParams.get("p_ids")];
    });
    expect(sent).toEqual([
      ["GET", "/rest/v1/rpc/owned_rounds", null],
      ["GET", "/rest/v1/rpc/owned_rounds", "{a,b}"],
    ]);
  });
});

describe("delete", () => {
  it("表を指定して削除を始め、絞りを当てる", async () => {
    // Given
    const { client, calls } = fakeClient({
      data: null,
      error: null,
      status: 204,
    });
    const database = createDatabase<"rounds">(() => client);

    // When
    await database.delete({
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: "p1" }],
    });

    // Then
    expect(calls).toEqual([
      ["from", ["preset_rounds"]],
      ["delete", []],
      ["eq", ["id", "p1"]],
    ]);
  });
});

describe("update", () => {
  it("表と値を指定して更新を始め、複数の絞りを渡した順にすべて当てる", async () => {
    // Given
    const { client, calls } = fakeClient({
      data: null,
      error: null,
      status: 204,
    });
    const database = createDatabase<"profile">(() => client);

    // When
    await database.update({
      table: "users",
      values: { name: "佐藤" },
      filters: [
        { op: "eq", column: "id", value: "u1" },
        { op: "is", column: "name", value: null },
      ],
    });

    // Then
    expect(calls).toEqual([
      ["from", ["users"]],
      ["update", [{ name: "佐藤" }]],
      ["eq", ["id", "u1"]],
      ["is", ["name", null]],
    ]);
  });
});

describe("rpc", () => {
  it("名前と引数だけを渡し、エラーが無い応答はエラーをnullで返す", async () => {
    // Given
    const { client, rpc } = fakeClient({ data: [1], error: null, status: 200 });
    const database = createDatabase<"rounds">(() => client);

    // When
    const response = await database.rpc("record_shots", { p_shots: [] });

    // Then
    expect(rpc).toHaveBeenCalledExactlyOnceWith("record_shots", {
      p_shots: [],
    });
    expect(response).toEqual({ data: [1], error: null, status: 200 });
  });

  it("接続の呼び出しが投げたら投げ直す", async () => {
    // Given
    const throwing = createDatabase<"rounds">(
      () =>
        ({
          rpc: () => {
            throw new Error("boom");
          },
        }) as unknown as SupabaseClient<Database>,
    );

    // When
    const calling = throwing.rpc("leave_round", { p_round_id: "r-1" });

    // Then
    await expect(calling).rejects.toThrow("boom");
  });
});

describe("持ち主ごとに呼べる関数", () => {
  it("持ち主の接続は、自分の関数だけを呼べ、ほかの持ち主の関数と端末に公開しない関数は型で止まる", async () => {
    // Given
    const { client, rpc } = fakeClient({
      data: null,
      error: null,
      status: 200,
    });
    const teams = createDatabase<"teams">(() => client);

    // When
    await teams.rpc("create_team", { p_name: "A" });
    const forbidden = () => {
      // @ts-expect-error ラウンドの関数は、チームの接続から呼べない
      void teams.rpc("create_round", {});
      // @ts-expect-error 行の判定だけが使う関数は、端末から呼べない
      void teams.rpc("is_team_member", { target_team_id: "t-1" });
      // @ts-expect-error 端末に公開しない関数の持ち主の接続は作れない
      createDatabase<"internal">(() => client);
    };

    // Then
    expect(rpc).toHaveBeenCalledExactlyOnceWith("create_team", { p_name: "A" });
    expect(forbidden).toBeTypeOf("function");
  });

  it("持ち主は、自分の関数の型だけを直せる", async () => {
    // Given
    type Functions = Database["public"]["Functions"];
    type Leave = Functions["leave_round"];
    type NullableLeave = {
      leave_round: Omit<Leave, "Args"> & {
        Args: { p_round_id: string | null };
      };
    };
    const { client, rpc } = fakeClient({
      data: null,
      error: null,
      status: 200,
    });
    const rounds = createDatabase<"rounds", NullableLeave>(() => client);

    // When
    await rounds.rpc("leave_round", { p_round_id: null });
    const forbidden = () => {
      // @ts-expect-error チームの関数の型は、ラウンドの持ち主が直せない
      createDatabase<"rounds", { create_team: Functions["create_team"] }>(
        () => client,
      );
    };

    // Then
    expect(rpc).toHaveBeenCalledExactlyOnceWith("leave_round", {
      p_round_id: null,
    });
    expect(forbidden).toBeTypeOf("function");
  });
});
