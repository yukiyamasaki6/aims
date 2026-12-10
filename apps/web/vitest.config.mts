import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.mts"],
    exclude: ["node_modules/**", "tests/e2e/**"],
    coverage: {
      enabled: true,
      provider: "v8",
      reporter: ["text-summary", "html"],
      // .ts/.tsx双方を計測対象とし、閾値はファイルごとに判定する。
      // 全体集計では、テストの薄いファイルが他のファイルのcoverageに埋もれて検出できないため。
      // 後からロジックが混入した場合に閾値で検出できるよう、型のみ・定数のみ・re-exportのみのファイルも含め、本番コードは原則すべて計測対象とする。
      // 除外は生成物とテスト用コードに限り、理由を記載する（テストファイルはVitestが自動で除外する）。
      // - src/types/supabase.ts: 生成物
      // - src/hooks/use-hydrated.ts: E2Eの待機に使う属性を出すためのテスト用コード
      // - src/**/*-test-helpers.{ts,tsx}: テスト補助。本番コードではない
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/types/supabase.ts",
        "src/hooks/use-hydrated.ts",
        "src/**/*-test-helpers.{ts,tsx}",
      ],
      thresholds: {
        perFile: true,
        statements: 90,
        branches: 85,
        functions: 95,
        lines: 90,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
