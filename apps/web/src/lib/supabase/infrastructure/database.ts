// biome-ignore-all lint/style/useNamingConvention: 生成した型(types/supabase.ts)のスキーマの形(Functions、Tables、Args、Returns、Row)と同じ名前で宣言するため。
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";
import type {
  DatabaseGateway,
  DbResponse,
  DbSchema,
} from "../contract/database";

// 問い合わせの組み立てで使う、ビルダーの形。生成した型は表の名前と列の名前を固定するが、ここは呼び出し側が文字列で指定する。
type FilterBuilder<B> = {
  eq(column: string, value: unknown): B;
  neq(column: string, value: unknown): B;
  is(column: string, value: unknown): B;
  in(column: string, values: readonly string[]): B;
  or(expression: string): B;
};

interface QueryBuilder extends FilterBuilder<QueryBuilder> {
  order(
    column: string,
    options?: { referencedTable?: string; ascending?: boolean },
  ): QueryBuilder;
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

// 実装の中では、表と列を文字列として扱う(型の検査は、約束の側が行う)。
type LooseFilter =
  | {
      op: "eq";
      column: string;
      referencedTable?: string;
      value: string | number | boolean | null;
    }
  | {
      op: "neq" | "is";
      column: string;
      value: string | number | boolean | null;
    }
  | { op: "in"; column: string; values: readonly string[] }
  | { op: "or"; expression: string };

type LooseSelect = {
  table: string;
  columns: string;
  filters?: readonly LooseFilter[];
  orders?: readonly {
    column: string;
    referencedTable?: string;
    ascending?: boolean;
  }[];
  single?: "maybe";
  retry?: boolean;
};

function applyFilter<B extends FilterBuilder<B>>(
  builder: B,
  filter: LooseFilter,
): B {
  switch (filter.op) {
    case "eq": {
      // 埋め込んだ表の列は、表の名前を前に付けて指定する。
      const column = filter.referencedTable
        ? `${filter.referencedTable}.${filter.column}`
        : filter.column;
      return builder.eq(column, filter.value);
    }
    case "neq":
      return builder.neq(filter.column, filter.value);
    case "is":
      return builder.is(filter.column, filter.value);
    case "in":
      return builder.in(filter.column, filter.values);
    case "or":
      return builder.or(filter.expression);
  }
}

type LooseOrder = NonNullable<LooseSelect["orders"]>[number];

// 値のある選択肢だけを渡す(無ければ列だけで呼ぶ)。
function applyOrder(builder: QueryBuilder, order: LooseOrder): QueryBuilder {
  const options = {
    ...(order.referencedTable
      ? { referencedTable: order.referencedTable }
      : {}),
    ...(order.ascending === undefined ? {} : { ascending: order.ascending }),
  };
  return Object.keys(options).length > 0
    ? builder.order(order.column, options)
    : builder.order(order.column);
}

function toResponse({ data, error, status }: DbResponse): DbResponse {
  return {
    data,
    error: error ? { code: error.code, message: error.message } : null,
    status,
  };
}

function applyFilters<B extends FilterBuilder<B>>(
  builder: B,
  filters: readonly LooseFilter[],
): B {
  return filters.reduce(applyFilter, builder);
}

async function readQuery(
  builder: QueryBuilder,
  query: Omit<LooseSelect, "table">,
): Promise<DbResponse> {
  let filtered = applyFilters(builder, query.filters ?? []);
  for (const order of query.orders ?? []) {
    filtered = applyOrder(filtered, order);
  }
  if (query.single === "maybe") filtered = filtered.maybeSingle();
  return toResponse(await filtered.retry(query.retry === true));
}

// 接続は、呼ぶたびに得る(環境変数の欠落は呼び出しの失敗になる)。
// スキーマ`S`は、使う側が生成した型(`Database["public"]`)の部分集合として宣言する。実行時の写しは変えない。
export function createSupabaseDatabase<S extends DbSchema = Database["public"]>(
  getClient: () => SupabaseClient<Database>,
): DatabaseGateway<S> {
  const client = () => getClient() as unknown as UntypedClient;
  const gateway = {
    async select(query: LooseSelect) {
      return readQuery(client().from(query.table).select(query.columns), query);
    },
    async selectRpc(
      name: string,
      args: object,
      query: Omit<LooseSelect, "table">,
    ) {
      const builder = client()
        .rpc(name, args, { get: true })
        .select(query.columns);
      return readQuery(builder, query);
    },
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
  return gateway as unknown as DatabaseGateway<S>;
}
