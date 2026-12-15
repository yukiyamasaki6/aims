import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.mts"],
    // E2Eの仕様(Playwright)は、Vitestで走らせない。DBに当てる検査は、vitest.db.config.mtsで走らせる。
    exclude: ["node_modules/**", "tests/e2e/**", "src/**/*.db.test.ts"],
    coverage: {
      enabled: true,
      provider: "v8",
      reporter: ["text-summary", "html"],
      // 網羅率は、テストの不足を見つけるための報告で、保証の指標ではない。閾値は置かない。
      // .ts/.tsx双方を計測対象とし、除外は生成物とテスト用コードに限り、理由を記載する(テストファイルはVitestが自動で除外する)。
      // - src/database-types.ts: 生成物
      // - src/**/*-test-helpers.{ts,tsx}: テスト補助。本番コードではない
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/database-types.ts", "src/**/*-test-helpers.{ts,tsx}"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
