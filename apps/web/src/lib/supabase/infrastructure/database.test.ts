// biome-ignore-all lint/style/useNamingConvention: 生成した型(types/supabase.ts)のスキーマの形(Functions、Tables、Args、Returns、Row)と同じ名前で宣言するため。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/types/supabase";
import { createSupabaseDatabase } from "./database";

type Call = [method: string, args: unknown[]];

// 接続は外部SDKの境界のため、呼ばれたメソッドを順に記録し、最後のretryで応答を返す偽のビルダーで模す。
function fakeClient(response: unknown) {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_, method) {
        // 再試行を指定しないDELETEは、ビルダーをそのままawaitして応答を得る。
        if (method === "then") {
          return (resolve: (value: unknown) => void) => resolve(response);
        }
        return (...args: unknown[]) => {
          calls.push([String(method), args]);
          return method === "retry" ? Promise.resolve(response) : builder;
        };
      },
    },
  );
  const rpc = vi.fn(async () => response);
  const client = {
    from: (table: string) => {
      calls.push(["from", [table]]);
      return builder;
    },
    rpc,
  } as unknown as SupabaseClient<Database>;
  return { client, calls, rpc };
}

const ok = { data: [{ id: "a" }], error: null, status: 200 };

describe("select", () => {
  it("表・列・フィルタ・並びの順に問い合わせを組み立て、最後に再試行の指定を付ける", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.select({
      table: "rounds",
      columns: "id, name",
      filters: [
        { op: "eq", column: "id", value: "r-1" },
        { op: "neq", column: "status", value: "in_progress" },
        { op: "is", column: "disabled_at", value: null },
        { op: "in", column: "id", values: ["a", "b"] },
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
      ["in", ["id", ["a", "b"]]],
      ["or", ["a.eq.1,b.eq.2"]],
      ["order", ["position_key", { referencedTable: "distances" }]],
      ["order", ["id"]],
      ["retry", [false]],
    ]);
    expect(response).toEqual(ok);
  });

  it("埋め込んだ表の列の条件は、表の道筋を付けた列で絞る", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({
      table: "rounds",
      columns: "id, round_owners!inner(user_id), distances(shots(disabled_at))",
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
          referencedTable: "distances.shots",
          value: null,
        },
      ],
    });

    // Then
    expect(calls).toContainEqual(["eq", ["round_owners.user_id", "user-1"]]);
    expect(calls).toContainEqual(["is", ["distances.shots.disabled_at", null]]);
  });

  it("retryにtrueを指定すると、パッケージの再試行を有効にする", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({ table: "rounds", columns: "*", retry: true });

    // Then
    expect(calls.at(-1)).toEqual(["retry", [true]]);
  });

  it("retryを指定しなければ、再試行なしを指定する", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({ table: "rounds", columns: "*" });

    // Then
    expect(calls.at(-1)).toEqual(["retry", [false]]);
  });

  it("並びの向きを渡すと、パッケージのorderにascendingが渡る", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({
      table: "rounds",
      columns: "id",
      orders: [
        { column: "date", ascending: false },
        { column: "id", ascending: true },
      ],
    });

    // Then
    const orders = calls.filter(([method]) => method === "order");
    expect(orders).toEqual([
      ["order", ["date", { ascending: false }]],
      ["order", ["id", { ascending: true }]],
    ]);
  });

  it("参照する表の並びでは、referencedTableとascendingが一緒に渡る", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({
      table: "rounds",
      columns: "id",
      orders: [
        {
          column: "position_key",
          referencedTable: "distances",
          ascending: false,
        },
      ],
    });

    // Then
    expect(calls).toContainEqual([
      "order",
      ["position_key", { referencedTable: "distances", ascending: false }],
    ]);
  });

  it("向きを省略すると、ascendingを渡さない呼び方のままである", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({
      table: "rounds",
      columns: "id",
      orders: [
        { column: "id" },
        { column: "position_key", referencedTable: "distances" },
      ],
    });

    // Then
    const orders = calls.filter(([method]) => method === "order");
    expect(orders).toEqual([
      ["order", ["id"]],
      ["order", ["position_key", { referencedTable: "distances" }]],
    ]);
  });

  it("1行を返す指定では、並びの後に最大1行の指定を付けてから再試行なしを指定する", async () => {
    // Given
    const { client, calls } = fakeClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.select({ table: "rounds", columns: "*", single: "maybe" });

    // Then
    expect(calls.map(([method]) => method)).toEqual([
      "from",
      "select",
      "maybeSingle",
      "retry",
    ]);
  });

  it("応答を、データ・エラーの符号と文言・HTTPの状態だけの平らな形で返す", async () => {
    // Given
    const { client } = fakeClient({
      data: null,
      error: { code: "42501", message: "forbidden", details: "x", hint: "y" },
      status: 403,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.select({ table: "rounds", columns: "*" });

    // Then
    expect(response).toEqual({
      data: null,
      error: { code: "42501", message: "forbidden" },
      status: 403,
    });
  });

  it("呼ぶたびに接続を得る。接続を得られないときは投げる", async () => {
    // Given
    const { client } = fakeClient(ok);
    const getClient = vi.fn(() => client);
    const database = createSupabaseDatabase(getClient);
    const failing = createSupabaseDatabase(() => {
      throw new Error("環境変数が無い");
    });

    // When
    await database.select({ table: "rounds", columns: "*" });
    await database.select({ table: "rounds", columns: "*" });

    // Then
    expect(getClient).toHaveBeenCalledTimes(2);
    await expect(
      failing.select({ table: "rounds", columns: "*" }),
    ).rejects.toThrow("環境変数が無い");
  });

  it("通信が失敗したとき、再試行せず1回の呼び出しでstatus 0になる", async () => {
    // Given
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const client = createClient<Database>(
      "https://example.supabase.co",
      "anon-key",
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchMock as unknown as typeof fetch },
      },
    );
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.select({ table: "rounds", columns: "*" });

    // Then
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(0);
  });
});

// 集合を返す関数の問い合わせは、rpcが返すビルダーに続けて組み立てる。呼び出しを同じ順の記録に残す。
function fakeFunctionClient(response: unknown) {
  const { client, calls } = fakeClient(response);
  const builder = (client as unknown as { from(table: string): unknown }).from(
    "unused",
  );
  calls.length = 0;
  const rpc = vi.fn((...args: unknown[]) => {
    calls.push(["rpc", args]);
    return builder;
  });
  return {
    client: { rpc } as unknown as SupabaseClient<Database>,
    calls,
  };
}

describe("selectRpc", () => {
  it("関数をGETで呼び、列・フィルタ・並びの順に組み立て、最後に再試行の指定を付けて、応答を平らな形で返す", async () => {
    // Given
    const { client, calls } = fakeFunctionClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.selectRpc(
      "owned_rounds",
      { p_ids: ["a", "b"] },
      {
        columns: "id, name",
        filters: [
          { op: "is", column: "disabled_at", value: null },
          { op: "neq", column: "status", value: "in_progress" },
          { op: "in", column: "id", values: ["a", "b"] },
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
          { column: "id", ascending: false },
        ],
      },
    );

    // Then
    expect(calls).toEqual([
      ["rpc", ["owned_rounds", { p_ids: ["a", "b"] }, { get: true }]],
      ["select", ["id, name"]],
      ["is", ["disabled_at", null]],
      ["neq", ["status", "in_progress"]],
      ["in", ["id", ["a", "b"]]],
      ["or", ["a.eq.1,b.eq.2"]],
      ["eq", ["round_owners.user_id", "user-1"]],
      ["order", ["position_key", { referencedTable: "distances" }]],
      ["order", ["id", { ascending: false }]],
      ["retry", [false]],
    ]);
    expect(response).toEqual(ok);
  });

  it("引数が空なら空の引数で呼び、retryにtrueを指定すると再試行を有効にする", async () => {
    // Given
    const { client, calls } = fakeFunctionClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.selectRpc(
      "owned_rounds",
      {},
      { columns: "id", retry: true },
    );

    // Then
    expect(calls).toEqual([
      ["rpc", ["owned_rounds", {}, { get: true }]],
      ["select", ["id"]],
      ["retry", [true]],
    ]);
  });

  it("1行を返す指定では、並びの後に最大1行の指定を付けてから再試行なしを指定する", async () => {
    // Given
    const { client, calls } = fakeFunctionClient(ok);
    const database = createSupabaseDatabase(() => client);

    // When
    await database.selectRpc(
      "owned_rounds",
      {},
      { columns: "id", orders: [{ column: "id" }], single: "maybe" },
    );

    // Then
    expect(calls.slice(2)).toEqual([
      ["order", ["id"]],
      ["maybeSingle", []],
      ["retry", [false]],
    ]);
  });

  it("エラーの応答は、投げずに、データ・エラーの符号と文言・HTTPの状態だけの平らな形で返す", async () => {
    // Given
    const { client } = fakeFunctionClient({
      data: null,
      error: { code: "42501", message: "denied", details: "x", hint: "y" },
      status: 403,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.selectRpc(
      "owned_rounds",
      {},
      { columns: "id" },
    );

    // Then
    expect(response).toEqual({
      data: null,
      error: { code: "42501", message: "denied" },
      status: 403,
    });
  });

  it("実際の接続では、p_idsの有無がURLの引数になるGETを送り、通信が失敗したら再試行せず1回の呼び出しでstatus 0になる", async () => {
    // Given
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => {
      throw new TypeError("Failed to fetch");
    });
    const client = createClient<Database>(
      "https://example.supabase.co",
      "anon-key",
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchMock as unknown as typeof fetch },
      },
    );
    const database = createSupabaseDatabase(() => client);

    // When
    const first = await database.selectRpc(
      "owned_rounds",
      {},
      { columns: "id" },
    );
    const next = await database.selectRpc(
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
    expect([first.status, next.status]).toEqual([0, 0]);
  });

  it("接続を得られないときは投げる", async () => {
    // Given
    const database = createSupabaseDatabase(() => {
      throw new Error("環境変数が無い");
    });

    // When
    const response = database.selectRpc("owned_rounds", {}, { columns: "id" });

    // Then
    await expect(response).rejects.toThrow("環境変数が無い");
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
    const database = createSupabaseDatabase(() => client);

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

  it("複数の絞りを、渡した順にすべて当てる", async () => {
    // Given
    const { client, calls } = fakeClient({
      data: null,
      error: null,
      status: 204,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    await database.delete({
      table: "preset_rounds",
      filters: [
        { op: "eq", column: "id", value: "p1" },
        { op: "is", column: "owner_id", value: null },
      ],
    });

    // Then
    expect(calls.map(([method, args]) => [method, ...args])).toEqual([
      ["from", "preset_rounds"],
      ["delete"],
      ["eq", "id", "p1"],
      ["is", "owner_id", null],
    ]);
  });

  it("応答を、データ・エラーの符号と文言・HTTPの状態だけの平らな形で返す", async () => {
    // Given
    const { client } = fakeClient({
      data: null,
      error: { code: "42501", message: "forbidden", details: "x", hint: "y" },
      status: 403,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.delete({
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: "p1" }],
    });

    // Then
    expect(response).toEqual({
      data: null,
      error: { code: "42501", message: "forbidden" },
      status: 403,
    });
  });

  it("通信が失敗したとき、投げずに、再試行せず1回の呼び出しでstatus 0の応答にする", async () => {
    // Given
    // 偽のビルダーの素通しでは「投げない」を観測できないため、実際のクライアントに失敗するfetchを渡す。
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const client = createClient<Database>(
      "https://example.supabase.co",
      "anon-key",
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchMock as unknown as typeof fetch },
      },
    );
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.delete({
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: "p1" }],
    });

    // Then
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(0);
  });

  it("呼ぶたびに接続を得る。接続を得られないときは投げる", async () => {
    // Given
    const { client } = fakeClient({ data: null, error: null, status: 204 });
    const getClient = vi.fn(() => client);
    const database = createSupabaseDatabase(getClient);
    const failing = createSupabaseDatabase(() => {
      throw new Error("環境変数が無い");
    });
    const command = {
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: "p1" }],
    } as const;

    // When
    await database.delete(command);
    await database.delete(command);

    // Then
    expect(getClient).toHaveBeenCalledTimes(2);
    await expect(failing.delete(command)).rejects.toThrow("環境変数が無い");
  });
});

describe("update", () => {
  const command = {
    table: "users",
    values: { name: "佐藤" },
    filters: [{ op: "eq", column: "id", value: "u1" }],
  } as const;

  it("表と値を指定して更新を始め、複数の絞りを渡した順にすべて当てる", async () => {
    // Given
    const { client, calls } = fakeClient({
      data: null,
      error: null,
      status: 204,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    await database.update({
      ...command,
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

  it("応答を、データ・エラーの符号と文言・HTTPの状態だけの平らな形で返す", async () => {
    // Given
    const { client } = fakeClient({
      data: null,
      error: { code: "23514", message: "violation", details: "x", hint: "y" },
      status: 400,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.update(command);

    // Then
    expect(response).toEqual({
      data: null,
      error: { code: "23514", message: "violation" },
      status: 400,
    });
  });

  it("通信が失敗したとき、投げずに、再試行せず1回の呼び出しでstatus 0の応答にする", async () => {
    // Given
    // 偽のビルダーの素通しでは「投げない」を観測できないため、実際のクライアントに失敗するfetchを渡す。
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const client = createClient<Database>(
      "https://example.supabase.co",
      "anon-key",
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchMock as unknown as typeof fetch },
      },
    );
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.update(command);

    // Then
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(0);
  });

  it("接続を得られないときは投げる", async () => {
    // Given
    const failing = createSupabaseDatabase(() => {
      throw new Error("環境変数が無い");
    });

    // When
    const updating = failing.update(command);

    // Then
    await expect(updating).rejects.toThrow("環境変数が無い");
  });
});

describe("rpc", () => {
  it("再試行の指定なしで、名前と引数を渡し、応答を平らな形で返す", async () => {
    // Given
    const { client, rpc } = fakeClient({
      data: [1],
      error: { code: "PT403", message: "denied", details: "x" },
      status: 400,
    });
    const database = createSupabaseDatabase(() => client);

    // When
    const response = await database.rpc("record_shots", { p_shots: [] });

    // Then
    expect(rpc).toHaveBeenCalledExactlyOnceWith("record_shots", {
      p_shots: [],
    });
    expect(response).toEqual({
      data: [1],
      error: { code: "PT403", message: "denied" },
      status: 400,
    });
  });

  it("エラーが無い応答は、エラーをnullで返し、接続の呼び出しが投げたら投げ直す", async () => {
    // Given
    const { client } = fakeClient({ data: 1, error: null, status: 200 });
    const ok = createSupabaseDatabase(() => client);
    const throwing = createSupabaseDatabase(
      () =>
        ({
          rpc: () => {
            throw new Error("boom");
          },
        }) as unknown as SupabaseClient<Database>,
    );

    // When
    const response = await ok.rpc("is_team_member", {
      target_team_id: "t-1",
    });

    // Then
    expect(response).toEqual({ data: 1, error: null, status: 200 });
    await expect(
      throwing.rpc("is_team_member", { target_team_id: "t-1" }),
    ).rejects.toThrow("boom");
  });
});
