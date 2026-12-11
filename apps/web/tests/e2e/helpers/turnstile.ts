import type { Page } from "@playwright/test";

// 常にパスするCloudflareの公式ダミーキー（NEXT_PUBLIC_TURNSTILE_SITE_KEY・
// TURNSTILE_SECRET_KEYとも1x0...AA系のテスト専用キーを使用）と組み合わせて
// 使う前提。challenges.cloudflare.comのスクリプト取得・ハンドシェイクという
// 外部ネットワーク通信そのものをこのテスト実行からゼロにするためのモック。
// window.turnstileを@marsidev/react-turnstileが期待する最小限のAPI
// （render/reset/remove/getResponse）でスタブ化し、render()の後に非同期で
// callbackへダミートークンを渡す。Supabase側はダミーのシークレット
// キーによりトークンの値を問わず検証を常に成功させるため、実際の
// signInWithOtp等のサーバー側フローには影響しない。
// callbackを呼んだ回数をwindow.e2eTurnstileTokenCountに数える(ページを読み込み直すと0に戻る)。
// window.e2eTurnstileReissueOnResetをテスト側がpage.addInitScript()で真にすると、
// reset()の後に最後に描いたウィジェットのcallbackへ新しいトークンを渡す(チェックの取り直しの再現)。
// テストは、waitForTurnstileTokenでトークンの受け取りと描画の反映を待つ。
const DUMMY_TOKEN = "mock-turnstile-token";

export async function mockTurnstile(page: Page): Promise<void> {
  await page.route("**/challenges.cloudflare.com/**", async (route) => {
    const url = route.request().url();

    if (url.includes("/turnstile/v0/api.js")) {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: `
          window.e2eTurnstileTokenCount = 0;
          function emitToken(options) {
            window.e2eTurnstileTokenCount++;
            options.callback("${DUMMY_TOKEN}");
          }
          // 最後に描いたウィジェットのoptions。resetはoptionsを持たないため保持する。
          var lastOptions = null;
          window.turnstile = {
            render: function (container, options) {
              lastOptions = options;
              if (options && typeof options.callback === "function") {
                setTimeout(function () { emitToken(options); }, 0);
              }
              return "mock-widget-id";
            },
            // window.e2eTurnstileReissueOnResetを真にすると、resetの後に新しいトークンを
            // 非同期で渡す(画面がトークンを消した後に届く)。既定ではトークンを発行しない。
            reset: function () {
              if (
                window.e2eTurnstileReissueOnReset &&
                lastOptions &&
                typeof lastOptions.callback === "function"
              ) {
                var options = lastOptions;
                setTimeout(function () { emitToken(options); }, 0);
              }
            },
            remove: function () {},
            execute: function () {},
            isExpired: function () { return false; },
            getResponse: function () { return "${DUMMY_TOKEN}"; },
          };
          if (typeof window.onloadTurnstileCallback === "function") {
            window.onloadTurnstileCallback();
          }
        `,
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "{}",
    });
  });
}

type TurnstileCounts = { e2eTurnstileTokenCount?: number };

// トークンの受け取りが指定の回数に達し、描画に反映されるまで待つ。
export async function waitForTurnstileToken(
  page: Page,
  count: number,
): Promise<void> {
  await page.waitForFunction(
    (expected) =>
      ((window as unknown as TurnstileCounts).e2eTurnstileTokenCount ?? 0) >=
      expected,
    count,
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}
