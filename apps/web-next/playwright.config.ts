import { defineConfig, devices } from "@playwright/test";

process.loadEnvFile(".env.local");

// E2Eの仕様は、旧い側(apps/web/tests/e2e)の1つを、旧と新の両方に当てる。ここでは起動のコマンドだけを新しい側にする(切り替えで除く)。
export default defineConfig({
  testDir: "../web/tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "html",
  use: {
    baseURL: "http://localhost:3100",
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
    {
      // 新しい側だけの仕様(旧い仕様に無い確認)。切り替えで、旧い仕様と同じ場所へ移す。
      name: "next-only",
      testDir: "./tests/e2e",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    // 旧い側と同じく、本番ビルドを毎回新しく起動する(reuseExistingServerは使わない)。ポートは旧い側と同じ3100で、旧と新を同時に起動しない。
    command: "PORT=3100 pnpm preview",
    url: "http://localhost:3100",
    timeout: 120 * 1000,
  },
});
