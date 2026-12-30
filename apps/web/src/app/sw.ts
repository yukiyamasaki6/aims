/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist } from "serwist";
import { framePathOf } from "@/routes";
import {
  createBrowserPartsCache,
  LATEST_PATH,
  PARTS_BASE,
  PREPARE_MESSAGE,
} from "@/sheet-parts";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    // biome-ignore lint/style/useNamingConvention: Serwistがビルド時に埋め込む名前
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// ページ内容・RSCなど利用者に依存しうるレスポンスはキャッシュ対象にしない
// (サインアウト後も前のユーザーのデータが残り続ける)。
// キャッシュするのはビルド成果物の静的アセットとデータを含まない画面の枠(サインイン画面を含む)で、
// どちらもプリキャッシュ(serwist.config.mjs)に入れる。
// 写真の認識の部品は、プリキャッシュとは別に、有効になった後に取得する。取得し終えた版だけを配る。
const parts = createBrowserPartsCache();

const serwist: Serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // 新しいビルドは、届いたらすぐに有効にする。開いたままの画面は読み込み直さず、
  // 次のアプリの中のリンクの移動で、移り先のページ全体を読み込む(update-activation.ts)。
  // clientsClaimは、初回の登録で最初の画面を制御するためと、開いたままの画面を新しいビルドの制御へ移すために使う。
  skipWaiting: true,
  clientsClaim: true,
  // 実行時の規則は、枠のある画面のナビゲーションだけで、プリキャッシュの枠を返す。
  // それ以外のリクエスト(枠のないナビゲーション、ナビゲーション以外の同一オリジンのリクエスト、
  // クロスオリジンのリクエスト)はどの規則にも当てず、Service Workerが応答せずブラウザが取得する
  // (全てを経由させるとTurnstileの検証が完了しなくなる不具合を確認したため)。
  runtimeCaching: [
    {
      // 部品の最新の版の一覧(latest.json)は、取得のために通信で読むので、ここでは応えない。
      matcher: ({ url, sameOrigin }) =>
        sameOrigin &&
        url.pathname.startsWith(`${PARTS_BASE}/`) &&
        url.pathname !== LATEST_PATH,
      handler: async ({ url }) =>
        (await parts.match(url.pathname)) ??
        new Response(null, { status: 404 }),
    },
    {
      matcher: ({ request, url }) =>
        request.mode === "navigate" && framePathOf(url.pathname) !== null,
      // インストールはプリキャッシュの全項目の保存が成功したときだけ成立するため、有効なService Workerは枠を必ず持つ。
      handler: async ({ url }) =>
        (await serwist.matchPrecache(
          framePathOf(url.pathname) as string,
        )) as Response,
    },
  ],
});

serwist.addEventListeners();

// 部品は、端末が使える画面から、必要な組を指して求められたときだけ取得する(WebGPUを使えない端末では取得しない)。
self.addEventListener("message", (event) => {
  if (
    event.data?.type !== PREPARE_MESSAGE ||
    typeof event.data.group !== "string"
  )
    return;
  event.waitUntil(parts.prepare(event.data.group).catch(() => {}));
});
