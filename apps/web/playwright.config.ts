import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { resolveLocalStack } from "./scripts/local-stack.mjs";

process.loadEnvFile(".env.local");

const stack = resolveLocalStack(path.resolve(__dirname, "../.."));
process.env.E2E_DATABASE_URL ??= stack.databaseUrl;
process.env.E2E_MAILPIT_URL ??= stack.mailpitUrl;
const appUrl = `http://localhost:${stack.appPort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "html",
  use: {
    baseURL: appUrl,
    // 再試行で通る不安定な失敗も原因を追えるよう、失敗した最初の実行と再試行のトレースを残す。
    trace: "retain-on-failure-and-retries",
  },
  projects: [
    {
      name: "setup",
      testMatch: /auth\.setup\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    // CI・ローカルとも本番ビルドで揃える。devモードのオンデマンド
    // コンパイル等のオーバーヘッドが全テストの並列実行時に積み重なり、
    // ロジック上は正しい遷移でもタイムアウトする原因になるため。
    // reuseExistingServerは使わない(既定のfalseのまま)。Playwright自身が実行のたびに必ず
    // 新しくサーバーを起動し、終了後は自分で後片付けするため、直前の
    // 実行が残した古いビルドを検証してしまうことがなく、個別テスト実行
    // （ファイル・-g指定）でも同様に保証される。
    // ポートは3000ではなく3100(linked worktreeは専用のポート)を使い、開発者が手動で動かしている
    // `pnpm preview`（3000番）と衝突しないようにする。
    command: `PORT=${stack.appPort} pnpm preview`,
    url: appUrl,
    timeout: 120 * 1000,
  },
});
