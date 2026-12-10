import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.mts"],
    // E2Eの仕様(Playwright)は、Vitestで走らせない(旧い側と同じ)。DBに当てる検査は、vitest.db.config.mtsで走らせる。
    exclude: ["node_modules/**", "tests/e2e/**", "src/**/*.db.test.ts"],
    coverage: {
      enabled: true,
      provider: "v8",
      reporter: ["text-summary", "html"],
      // .ts/.tsx双方を計測対象とし、閾値はファイルごとに判定する。
      // 全体集計では、テストの薄いファイルが他のファイルのcoverageに埋もれて検出できないため。
      // 後からロジックが混入した場合に閾値で検出できるよう、型のみ・定数のみ・re-exportのみのファイルも含め、本番コードは原則すべて計測対象とする。
      // 除外は生成物とテスト用コードに限り、理由を記載する（テストファイルはVitestが自動で除外する）。
      // - src/database-types.ts: 生成物
      // - src/**/*-test-helpers.{ts,tsx}: テスト補助。本番コードではない
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/database-types.ts", "src/**/*-test-helpers.{ts,tsx}"],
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
