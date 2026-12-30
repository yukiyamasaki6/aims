// 部品の取得のブラウザ側の実装。Service Workerが使うキャッシュの保存・通信・ハッシュと、画面が使う準備の要求と状態の読み取り。
import {
  createPartsCache,
  MANIFEST_PATH,
  type PartsCache,
  type PartsManifest,
} from "./parts-cache";

// 画面からService Workerへ、部品の取得を求める合図。
export const PREPARE_MESSAGE = "sheet-parts:prepare";

// Service Workerの中で、部品の取得と配信の能力を作る。
export function createBrowserPartsCache(): PartsCache {
  return createPartsCache({
    caches,
    fetch: (path) => fetch(path, { cache: "no-store" }),
    digest: async (bytes) =>
      [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(""),
  });
}

// 画面から、Service Workerに部品の取得を求める。Service Workerが無い環境では何もしない。
export async function requestPartsPreparation(group: string): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  registration.active?.postMessage({ type: PREPARE_MESSAGE, group });
}

// 使える部品の版。組を取得し終えていなければnull(準備中)。
export async function readPartsManifest(
  group: string,
): Promise<PartsManifest | null> {
  const response = await fetch(MANIFEST_PATH);
  if (!response.ok) return null;
  const manifest = (await response.json()) as PartsManifest;
  return manifest.fetched === group ? manifest : null;
}
