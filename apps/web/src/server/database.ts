// 能力ごとに呼べる関数を絞った、データベースへの接続。問い合わせ、更新、削除、関数の呼び出しを、外部の型を含まない平らな応答で返す。
// 呼べる関数は関数の持ち主の表(function-owners.ts)から、読み書きできる表は表の読み手の表(table-readers.ts)から導く。
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/database-types";
import { createClient } from "./browser-client";
import type { CallerOwner, FunctionsOf } from "./function-owners";
import type { TablesOf } from "./table-readers";

type FunctionShape = { Args: object; Returns: unknown };

// データベースのスキーマの形。関数ごとの引数と戻り値、表ごとの行。
type DbSchema = {
  Functions: Record<string, FunctionShape>;
  Tables: Record<string, { Row: object }>;
};

// 応答。例外: 接続を得られないときと、呼び出しが投げたときは投げる。使う側は通信の失敗と同じに扱う。
export type DbResponse<T = unknown> = {
  data: T | null;
  error: { code?: string; message?: string } | null;
  // HTTPの状態。通信の失敗は0。
  status: number;
};

type TableOf<S extends DbSchema> = keyof S["Tables"] & string;
type ColumnOf<
  S extends DbSchema,
  T extends TableOf<S>,
> = keyof S["Tables"][T]["Row"] & string;

type DbColumnFilter<C extends string> =
  | {
      op: "eq" | "neq" | "is";
      column: C;
      value: string | number | boolean | null;
    }
  | { op: "or"; expression: string };

type DbFilter<S extends DbSchema, T extends TableOf<S>> = DbColumnFilter<
  ColumnOf<S, T>
>;

// 埋め込める表。埋め込みは列の文字列に書き、型で確かめないので、持ち主で絞らず、生成型の全ての表にする。
type EmbeddedTables = Database["public"]["Tables"];
type EmbeddedTable = keyof EmbeddedTables & string;
type EmbeddedColumnOf<R extends EmbeddedTable> =
  keyof EmbeddedTables[R]["Row"] & string;

// 埋め込んだ表の列の条件。問い合わせだけが使う。列は、埋め込んだ表の列である。
type DbReferencedFilter = {
  [R in EmbeddedTable]: {
    op: "eq" | "is";
    column: EmbeddedColumnOf<R>;
    referencedTable: R;
    value: string | number | boolean | null;
  };
}[EmbeddedTable];

// 並びは昇順。
type DbColumnOrder<C extends string> =
  | { column: C }
  | {
      [R in EmbeddedTable]: {
        column: EmbeddedColumnOf<R>;
        referencedTable: R;
      };
    }[EmbeddedTable];

type SetFunctionOf<S extends DbSchema> = {
  [N in keyof S["Functions"] &
    string]: S["Functions"][N]["Returns"] extends object[] ? N : never;
}[keyof S["Functions"] & string];

type FunctionColumnOf<
  S extends DbSchema,
  N extends SetFunctionOf<S>,
> = S["Functions"][N]["Returns"] extends (infer Row)[]
  ? keyof Row & string
  : never;

// 集合を返す関数をGETで読み、返る行と埋め込んだ表に条件と並びを付ける。
type DbFunctionSelect<S extends DbSchema, N extends SetFunctionOf<S>> = {
  columns: string;
  filters?: readonly (
    | DbColumnFilter<FunctionColumnOf<S, N>>
    | DbReferencedFilter
  )[];
  orders?: readonly DbColumnOrder<FunctionColumnOf<S, N>>[];
  single?: "maybe";
  retry?: boolean;
};

type DbSelect<S extends DbSchema, T extends TableOf<S>> = {
  table: T;
  // 列の文字列と`or`の式は、文字列で、型では確かめない。
  columns: string;
  filters?: readonly (DbFilter<S, T> | DbReferencedFilter)[];
  orders?: readonly DbColumnOrder<ColumnOf<S, T>>[];
  // 1行を返す問い合わせ。無ければdataがnull。
  single?: "maybe";
  // 通信の失敗と一時的なサーバーの失敗(503、520)を、ライブラリが自動で再試行するか。既定は再試行しない。
  retry?: boolean;
};

// 1行以上を絞る削除。絞りの無い削除は型で書けない。
type DbDelete<S extends DbSchema, T extends TableOf<S>> = {
  table: T;
  filters: readonly [DbFilter<S, T>, ...DbFilter<S, T>[]];
};

// 1行以上を絞る更新。削除と同じく、絞りの無い更新は型で書けない。
type DbUpdate<S extends DbSchema, T extends TableOf<S>> = DbDelete<S, T> & {
  values: Partial<S["Tables"][T]["Row"]>;
};

export type DatabaseGateway<S extends DbSchema> = {
  // 問い合わせは、`retry`を指定したときだけ、ライブラリの再試行を使う。
  select<T extends TableOf<S>>(query: DbSelect<S, T>): Promise<DbResponse>;
  selectRpc<N extends SetFunctionOf<S>>(
    name: N,
    args: S["Functions"][N]["Args"],
    query: DbFunctionSelect<S, N>,
  ): Promise<DbResponse>;
  update<T extends TableOf<S>>(command: DbUpdate<S, T>): Promise<DbResponse>;
  delete<T extends TableOf<S>>(command: DbDelete<S, T>): Promise<DbResponse>;
  rpc<N extends keyof S["Functions"] & string>(
    name: N,
    args: S["Functions"][N]["Args"],
  ): Promise<DbResponse<S["Functions"][N]["Returns"]>>;
};

// 持ち主が、生成型の関数の型を直すときの形(SQLがnullを受け付けるのに、生成型が値の型だけで出す引数など)。キーは持ち主の関数に限る。
type FunctionOverrides<O extends CallerOwner, F> = {
  [K in keyof F]: K extends keyof FunctionsOf<O> ? FunctionShape : never;
};

// 持ち主Oの接続のスキーマ。関数は持ち主の関数だけで、Fで直したものはFの型になる。表は、Oが読み手の表だけである。
export type DbSchemaOf<O extends CallerOwner, F = Record<never, never>> = {
  Functions: Omit<FunctionsOf<O>, keyof F> & F;
  Tables: TablesOf<O>;
};

// 実装の中では、ビルダーの表と列を文字列として扱う(型の検査は、上の約束の側が行う)。
type FilterBuilder<B> = {
  eq(column: string, value: unknown): B;
  neq(column: string, value: unknown): B;
  is(column: string, value: unknown): B;
  or(expression: string): B;
};

interface QueryBuilder extends FilterBuilder<QueryBuilder> {
  order(column: string, options?: { referencedTable: string }): QueryBuilder;
  maybeSingle(): QueryBuilder;
  retry(enabled: boolean): PromiseLike<DbResponse>;
}

// 更新と削除のビルダー。
interface WriteBuilder
  extends FilterBuilder<WriteBuilder>,
    PromiseLike<DbResponse> {}

type UntypedClient = {
  from(table: string): {
    select(columns: string): QueryBuilder;
    update(values: object): WriteBuilder;
    delete(): WriteBuilder;
  };
  rpc(name: string, args: Record<string, unknown>): PromiseLike<DbResponse>;
  rpc(
    name: string,
    args: object,
    options: { get: true },
  ): { select(columns: string): QueryBuilder };
};

type LooseFilter =
  | {
      op: "eq" | "neq" | "is";
      column: string;
      referencedTable?: string;
      value: string | number | boolean | null;
    }
  | { op: "or"; expression: string };

type LooseOrder = { column: string; referencedTable?: string };

type LooseQuery = {
  columns: string;
  filters?: readonly LooseFilter[];
  orders?: readonly LooseOrder[];
  single?: "maybe";
  retry?: boolean;
};

// 埋め込んだ表の列は、表の名前を前に付けて指定する。
function columnOf(filter: { column: string; referencedTable?: string }) {
  return filter.referencedTable
    ? `${filter.referencedTable}.${filter.column}`
    : filter.column;
}

function applyFilter<B extends FilterBuilder<B>>(
  builder: B,
  filter: LooseFilter,
): B {
  switch (filter.op) {
    case "eq":
      return builder.eq(columnOf(filter), filter.value);
    case "neq":
      return builder.neq(columnOf(filter), filter.value);
    case "is":
      return builder.is(columnOf(filter), filter.value);
    case "or":
      return builder.or(filter.expression);
  }
}

function applyFilters<B extends FilterBuilder<B>>(
  builder: B,
  filters: readonly LooseFilter[],
): B {
  return filters.reduce(applyFilter, builder);
}

// 埋め込んだ表の並びだけ、表の名前を渡す。
function applyOrder(builder: QueryBuilder, order: LooseOrder): QueryBuilder {
  return order.referencedTable
    ? builder.order(order.column, { referencedTable: order.referencedTable })
    : builder.order(order.column);
}

function toResponse({ data, error, status }: DbResponse): DbResponse {
  return {
    data,
    error: error ? { code: error.code, message: error.message } : null,
    status,
  };
}

async function readQuery(
  builder: QueryBuilder,
  query: LooseQuery,
): Promise<DbResponse> {
  let filtered = applyFilters(builder, query.filters ?? []);
  for (const order of query.orders ?? []) {
    filtered = applyOrder(filtered, order);
  }
  if (query.single === "maybe") filtered = filtered.maybeSingle();
  return toResponse(await filtered.retry(query.retry === true));
}

// 持ち主Oの接続。接続は、呼ぶたびに得る(環境変数の欠落は、呼び出しの失敗になる)。
// 生成型の関数の型を直すときは、Fに直した関数の型を渡す。実行時の写しは変えない。
export function createDatabase<
  O extends CallerOwner,
  F extends FunctionOverrides<O, F> = Record<never, never>,
>(
  getClient: () => SupabaseClient<Database> = createClient,
): DatabaseGateway<DbSchemaOf<O, F>> {
  const client = () => getClient() as unknown as UntypedClient;
  const gateway = {
    select: async (query: LooseQuery & { table: string }) =>
      readQuery(client().from(query.table).select(query.columns), query),
    selectRpc: async (name: string, args: object, query: LooseQuery) =>
      readQuery(
        client().rpc(name, args, { get: true }).select(query.columns),
        query,
      ),
    async update(command: {
      table: string;
      values: object;
      filters: readonly LooseFilter[];
    }) {
      const builder = client().from(command.table).update(command.values);
      return toResponse(await applyFilters(builder, command.filters));
    },
    async delete(command: { table: string; filters: readonly LooseFilter[] }) {
      const builder = client().from(command.table).delete();
      return toResponse(await applyFilters(builder, command.filters));
    },
    // 戻り値の型は、生成した型の宣言どおりに返ることを前提にする(実行時の写しは変えない)。
    rpc: async (name: string, args: object) =>
      toResponse(await client().rpc(name, args as Record<string, unknown>)),
  };
  return gateway as unknown as DatabaseGateway<DbSchemaOf<O, F>>;
}
