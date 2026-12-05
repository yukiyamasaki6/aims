import { type BrowserContext, expect, type Page } from "@playwright/test";
import { waitForHydration } from "./auth";

// オフラインのまま画面を移るため、Service Workerがページを制御するまで待つ。
// 登録の途中で移った文書は制御されず、`clients.claim()`が先に終わっていると`controllerchange`が来ないため、制御されていなければ読み込み直す。
// `waitForHydration: false`は、水和の完了を表す要素が前提にできない画面で、読み込み直した後の水和待ちを省く。
export async function waitForServiceWorkerControl(
  page: Page,
  options: { waitForHydration?: boolean } = {},
) {
  const { waitForHydration: shouldWaitForHydration = true } = options;
  const controlled = () =>
    page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller !== null;
    });
  if (!(await controlled())) {
    await page.reload();
    if (shouldWaitForHydration) await waitForHydration(page);
    // 一覧の取得など、水和の描画で始まる取得が終わる前に、オフラインにされないようにする(待たないと、オフラインで削除して復帰を確かめるテストなどが失敗する)。
    // 詳細の取得は始まる前に待ちが終わることがあるため、内容を前提にするテストは自分で内容の表示を待つ。
    await page.waitForLoadState("networkidle");
    expect(await controlled()).toBe(true);
  }
}

// `goOffline`から`comeBackOnline`の通信の再開までの間のcontext。通信を止めるヘルパーが、オフラインの間に届いた要求を見分けるために使う。
const offlineContexts = new WeakSet<BrowserContext>();

export function isOffline(context: BrowserContext): boolean {
  return offlineContexts.has(context);
}

// Playwrightの`setOffline`は、オフラインのまま開いた新しい文書で`navigator.onLine`をtrueのままにする。
// 実機の回線断のように、通信の遮断に加えて`onLine`をfalseにする。
// init scriptはcontext全体に残るため、復帰後に開く新規文書は`onLine`がfalseに戻る。
export async function goOffline(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { e2eOffline: boolean };
    w.e2eOffline = true;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => !w.e2eOffline,
    });
  });
  offlineContexts.add(context);
  await context.setOffline(true);
}

export async function comeBackOnline(context: BrowserContext, page: Page) {
  await context.setOffline(false);
  offlineContexts.delete(context);
  await page.evaluate(() => {
    (window as unknown as { e2eOffline: boolean }).e2eOffline = false;
    window.dispatchEvent(new Event("online"));
  });
}
