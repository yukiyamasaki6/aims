import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { resolveLocalStack } from "./scripts/local-stack.mjs";

// DBに当てる検査(`src/**/*.db.test.ts`)。ローカルのSupabaseの起動と`supabase db reset`の後に走らせる。
// 接続先は環境変数で、無ければ`.env.local`(ローカルのSupabaseの値)から読む。
if (existsSync(".env.local") && !process.env.NEXT_PUBLIC_SUPABASE_URL) {
  process.loadEnvFile(".env.local");
}

const stack = resolveLocalStack(path.resolve(import.meta.dirname, "../.."));
process.env.DB_TEST_DATABASE_URL ??= stack.databaseUrl;

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.db.test.ts"],
    testTimeout: 30_000,
    // 競合の検査は、履歴の表を共有ロックして書き込みを止めるため、並行するファイルのロックの待ちと干渉する。
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
