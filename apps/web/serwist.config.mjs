import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { generateGlobPatterns, serwist } from "@serwist/next/config";
import { FRAME_PATHS, SW_PATH } from "./src/routes.ts";

// 画面の枠(サインイン画面とサインイン後の画面の静的なHTML)は、そのままのパスで、HTMLの内容ハッシュをリビジョンにして、資産と同じプリキャッシュに入れる。枠の一覧は経路表から導き、枠のHTMLはビルド成果物の`.next/server/app<枠の経路>.html`にある。HTMLが無ければreadFileSyncが失敗し、ビルドも失敗する。
const frameEntries = FRAME_PATHS.map((framePath) => ({
  url: framePath,
  revision: createHash("md5")
    .update(readFileSync(`.next/server/app${framePath}.html`))
    .digest("hex"),
}));

export default serwist({
  swSrc: "src/app/sw.ts",
  swDest: `public${SW_PATH}`,
  // プリレンダーされたページは、自動ではプリキャッシュしない。枠は上のframeEntriesで明示的に入れる。
  precachePrerendered: false,
  // 既定の対象(JS・CSS・画像など)に、フォント(woff2)を足す。woff2のURLはハッシュを含む。
  globPatterns: [...generateGlobPatterns(".next/"), ".next/static/**/*.woff2"],
  additionalPrecacheEntries: frameEntries,
  // 共有の画像は共有先が取得するもので、端末は使わない。Next.jsがstaticにも出力するため、既定の対象から除く。
  // 写真の認識の部品は、プリキャッシュに入れず、別のキャッシュに有効になった後で取得する(`sheet-parts`)。
  globIgnores: [
    ".next/static/media/opengraph-image.*",
    "public/sheet-reading/**",
  ],
});
