import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { generateGlobPatterns, serwist } from "@serwist/next/config";
import { FRAME_PATHS, frameHtmlOf, SW_PATH } from "./src/routes.ts";

// 画面の枠(サインイン後の画面の静的なHTML。proxy.tsの対象外で、未認証でも転送されない)は、そのままのパスで、HTMLの内容ハッシュをリビジョンにして、資産と同じプリキャッシュに入れる。リビジョンはビルドごとに自動で算出し、手動の更新を要らなくする。HTMLが無ければreadFileSyncが失敗し、ビルドも失敗する。
const frameEntries = FRAME_PATHS.map((framePath) => ({
  url: framePath,
  revision: createHash("md5")
    .update(readFileSync(`.next/server/app/${frameHtmlOf(framePath)}`))
    .digest("hex"),
}));

export default serwist({
  swSrc: "src/app/sw.ts",
  swDest: `public${SW_PATH}`,
  // プリレンダーされたページは、自動ではプリキャッシュしない。/signinは認証状態によって
  // 転送先が変わり、/は枠を持たない。枠は上のframeEntriesで明示的に入れる。詳細はsw.tsのコメント参照。
  precachePrerendered: false,
  // 既定の対象(JS・CSS・画像など)に、フォント(woff2)を足す。woff2のURLはハッシュを含む。
  globPatterns: [...generateGlobPatterns(".next/"), ".next/static/**/*.woff2"],
  additionalPrecacheEntries: frameEntries,
});
