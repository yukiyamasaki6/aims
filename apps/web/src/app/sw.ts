/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist } from "serwist";
import { roundFramePathOf } from "@/features/rounds/domain/round-routes";
import { teamFramePathOf } from "@/features/teams/domain/team-routes";
import { shellUrlOf } from "@/routes";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    // biome-ignore lint/style/useNamingConvention: Serwistがビルド時に埋め込む名前
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// ナビゲーションのpathnameに対応する枠の配布URL。無ければnull。
function frameUrlOf(pathname: string): string | null {
  const framePath = roundFramePathOf(pathname) ?? teamFramePathOf(pathname);
  return framePath === null ? null : shellUrlOf(framePath);
}

// ページ内容・RSCなど認証状態に依存するレスポンスはキャッシュ対象にしない
// (サインアウト後も前のユーザーのデータが残り続けたり、認証ガードの
// リダイレクトがキャッシュ済みレスポンスにより迂回されたりする)。
// キャッシュするのはビルド成果物の静的アセットとデータを含まない画面の枠で、
// どちらもプリキャッシュ(serwist.config.mjs)に入れる。
const serwist: Serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // 新しいビルドは待機させ、ページ(SwUpdateActivator)のSKIP_WAITINGで有効にする
  // （Serwistが既定で待ち受ける）。clientsClaimは、初回の登録で最初の画面を
  // 制御するために残す。
  clientsClaim: true,
  // 実行時の規則は、枠のある画面のナビゲーションだけで、プリキャッシュの枠を返す。
  // それ以外のリクエスト(枠のないナビゲーション、ナビゲーション以外の同一オリジンのリクエスト、
  // クロスオリジンのリクエスト)はどの規則にも当てず、Service Workerが応答せずブラウザが取得する
  // (全てを経由させるとTurnstileの検証が完了しなくなる不具合を確認したため)。
  runtimeCaching: [
    {
      matcher: ({ request, url }) =>
        request.mode === "navigate" && frameUrlOf(url.pathname) !== null,
      // インストールはプリキャッシュの全項目の保存が成功したときだけ成立するため、有効なService Workerは枠を必ず持つ。
      handler: async ({ url }) =>
        (await serwist.matchPrecache(
          frameUrlOf(url.pathname) as string,
        )) as Response,
    },
  ],
});

serwist.addEventListeners();
