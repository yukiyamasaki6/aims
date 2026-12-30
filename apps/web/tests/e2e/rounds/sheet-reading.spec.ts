import path from "node:path";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { expect, test } from "../fixtures";
import { CASE_USER_STATE_PATH, waitForHydration } from "../helpers/auth";
import { cell } from "../helpers/score-cells";
import {
  goOffline,
  waitForServiceWorkerControl,
} from "../helpers/service-worker";

const roundsText = translatorFor("rounds");

test.use({
  storageState: CASE_USER_STATE_PATH,
  // ヘッドレスのChromiumでWebGPUを使えるようにする(Vulkanの実装が要る)。
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--enable-features=Vulkan,WebGPU",
      "--use-angle=vulkan",
      "--ignore-gpu-blocklist",
    ],
  },
});

// 研究側(aims-lab)の人工データから作った、屋外・2距離のスコアシートの写真(実物の写真ではない)。
const PHOTO = path.join(__dirname, "../assets/synthetic-sheet.jpg");

test.describe("写真から記録", () => {
  test("部品を取得した後は、オフラインのまま、写真から屋外のラウンドが記録され、既存の詳細に表示される", async ({
    page,
    context,
  }) => {
    // Given
    test.setTimeout(180_000);
    await page.goto("/rounds");
    await waitForHydration(page);
    await waitForServiceWorkerControl(page);
    const button = page.getByTestId("sheet-read-button");
    await expect(
      page.getByRole("button", { name: roundsText("sheetReadCamera") }),
    ).toBeEnabled({ timeout: 120_000 });
    const camera = await button.boundingBox();
    const start = await page.getByTestId("new-round-fab").boundingBox();
    expect(camera && start && camera.x + camera.width <= start.x).toBe(true);
    await goOffline(context);

    // When
    await page.getByTestId("sheet-camera-input").setInputFiles(PHOTO);

    // Then
    await expect(page).toHaveURL(/\/rounds\/[0-9a-f-]{36}$/, {
      timeout: 60_000,
    });
    await expect(page.getByTestId("round-summary")).toBeVisible();
    await expect(cell(page, 1, 1, 1)).not.toBeEmpty();
    await expect(button).toHaveCount(0);
  });

  test("WebGPUを使えない端末では、カメラのボタンを出さず、部品を取得しない", async ({
    page,
  }) => {
    // Given
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", { value: undefined });
    });
    const requested: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/sheet-reading/"))
        requested.push(request.url());
    });

    // When
    await page.goto("/rounds");
    await waitForHydration(page);

    // Then
    await expect(page.getByTestId("new-round-fab")).toBeVisible();
    await expect(page.getByTestId("sheet-read-button")).toHaveCount(0);
    expect(requested).toEqual([]);
  });
});
