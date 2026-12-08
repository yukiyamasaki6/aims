// biome-ignore-all lint/style/useNamingConvention: 生成した型(types/supabase.ts)のスキーマの形(Functions、Tables、Args、Returns、Row)と同じ名前で宣言するため。
// データベースのスキーマの形。技術の型を含まない。関数ごとの引数と戻り値、表ごとの行。
export type DbSchema = {
  Functions: Record<string, { Args: object; Returns: unknown }>;
  Tables: Record<string, { Row: object }>;
};

// データベースへの問い合わせ、更新、削除、手続きの呼び出し。応答は外部の型を含まない、平らな形で返す。
// 例外: 投げることがある(接続を得られない、呼び出しが投げた)。使う側は通信の失敗と同じに扱う。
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
  | { op: "in"; column: C; values: readonly string[] }
  | { op: "or"; expression: string };

type DbFilter<S extends DbSchema, T extends TableOf<S>> = DbColumnFilter<
  ColumnOf<S, T>
>;

// 埋め込んだ表の列の条件。問い合わせだけが使う。表は、埋め込んだ表か、その中に埋め込んだ表(`distances.shots`のように点でつなぐ)で、列はその表の列である。
type DbReferencedFilter<S extends DbSchema> = {
  [R in TableOf<S>]: {
    op: "eq" | "is";
    column: ColumnOf<S, R>;
    referencedTable: R | `${TableOf<S>}.${R}`;
    value: string | number | boolean | null;
  };
}[TableOf<S>];

// ascendingの既定は昇順。
type DbColumnOrder<S extends DbSchema, C extends string> =
  | { column: C; ascending?: boolean }
  | {
      [R in TableOf<S>]: {
        column: ColumnOf<S, R>;
        referencedTable: R;
        ascending?: boolean;
      };
    }[TableOf<S>];

export type DbOrder<S extends DbSchema, T extends TableOf<S>> = DbColumnOrder<
  S,
  ColumnOf<S, T>
>;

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
    | DbReferencedFilter<S>
  )[];
  orders?: readonly DbColumnOrder<S, FunctionColumnOf<S, N>>[];
  single?: "maybe";
  retry?: boolean;
};

type DbSelect<S extends DbSchema, T extends TableOf<S>> = {
  table: T;
  // 列の文字列と`or`の式は、文字列で、型では確かめない。
  columns: string;
  filters?: readonly (DbFilter<S, T> | DbReferencedFilter<S>)[];
  orders?: readonly DbOrder<S, T>[];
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
  // 問い合わせは、`retry`を指定したときだけ、パッケージの再試行を使う。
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
