import type { Page } from "@playwright/test";

// 常にパスするCloudflareの公式ダミーキー（NEXT_PUBLIC_TURNSTILE_SITE_KEY・
// TURNSTILE_SECRET_KEYとも1x0...AA系のテスト専用キーを使用）と組み合わせて
// 使う前提。challenges.cloudflare.comのスクリプト取得・ハンドシェイクという
// 外部ネットワーク通信そのものをこのテスト実行からゼロにするためのモック。
// window.turnstileを@marsidev/react-turnstileが期待する最小限のAPI
// （render/reset/remove/getResponse）でスタブ化し、render()呼び出し時に
// 即座にcallbackへダミートークンを渡す。Supabase側はダミーのシークレット
// キーによりトークンの値を問わず検証を常に成功させるため、実際の
// signInWithOtp等のサーバー側フローには影響しない。
// callbackを呼んだ回数をwindow.e2eTurnstileTokenCountに数える(ページを読み込み直すと0に戻る)。
// window.e2eTurnstileReissueOnResetをテスト側がpage.addInitScript()で真にすると、
// reset()の後に最後に描いたウィジェットのcallbackへ新しいトークンを渡す(チェックの取り直しの再現)。
// window.e2eTurnstileFailFromCallで止めた(トークンを渡さずに描かれた)ウィジェットのうち、最後に描いたものの
// callbackへ、window.e2eTurnstileRelease()がトークンを渡す(自動のチェックが利用者の操作より遅れて終わる状態の再現)。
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
          window.e2eTurnstileRenderCount = 0;
          window.e2eTurnstileTokenCount = 0;
          function emitToken(options) {
            window.e2eTurnstileTokenCount++;
            options.callback("${DUMMY_TOKEN}");
          }
          // 最後に描いたウィジェットのoptions。resetはoptionsを持たないため保持する。
          var lastOptions = null;
          // トークンを渡さずに止めた最後のウィジェットのoptions。
          var lastStalledOptions = null;
          window.e2eTurnstileRelease = function () {
            if (lastStalledOptions) emitToken(lastStalledOptions);
          };
          window.turnstile = {
            render: function (container, options) {
              window.e2eTurnstileRenderCount++;
              lastOptions = options;
              // window.e2eTurnstileFailFromCallをテスト側がpage.addInitScript()で
              // 事前に設定しておくと、指定した呼び出し回数目以降のウィジェットだけ
              // callbackを発火させない（captcha未完了の状態を再現する）。それより
              // 前の呼び出し（例: メール入力ステップの1回目）は通常通り成功する。
              var shouldFail =
                window.e2eTurnstileFailFromCall &&
                window.e2eTurnstileRenderCount >= window.e2eTurnstileFailFromCall;
              if (shouldFail) {
                lastStalledOptions = options;
              } else if (options && typeof options.callback === "function") {
                setTimeout(function () { emitToken(options); }, 0);
              }
              return "mock-widget-id-" + window.e2eTurnstileRenderCount;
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
