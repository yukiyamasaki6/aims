/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    // biome-ignore lint/style/useNamingConvention: Serwistがビルド時に埋め込む名前
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// 積み途中の最小の形：ビルドが渡すプリキャッシュの一覧(静的な資産と、経路の表から導いた画面の枠)を受け取って保存するだけ。
// 枠を返す仕組み(ナビゲーションへの応答)と、新しい版の有効化(版の切替)は、段7でこのファイルに足す。
const serwist: Serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
});

serwist.addEventListeners();
