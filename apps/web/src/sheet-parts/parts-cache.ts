// 写真の認識に使う部品(モデルと、実行環境と、認識のコード)の端末への取得と配信。
// 部品は、アプリの更新のプリキャッシュとは別のキャッシュに、版ごとに保存する。全てのファイルを取得し、ハッシュを確かめ、一覧を最後に書いて初めて、その版が使える。一覧が無い版は使わない。
// ブラウザのキャッシュの保存・通信・ハッシュは、呼び出し側が渡す。

export const PARTS_BASE = "/sheet-reading";
export const LATEST_PATH = `${PARTS_BASE}/latest.json`;
export const MANIFEST_PATH = `${PARTS_BASE}/manifest.json`;

// 部品の一覧。groupを持つファイルは、その組を取得するときだけ取得する(モデルの精度の違いなど)。groupを持たないファイルは、常に取得する。
export type PartsManifest = {
  version: string;
  files: { name: string; size: number; hash: string; group?: string }[];
  // 取得し終えた組(取得し終えた版の一覧にだけ入る)。
  fetched?: string;
};

export type PartsDeps = {
  caches: Pick<CacheStorage, "open" | "keys" | "delete">;
  fetch(path: string): Promise<Response>;
  // SHA-256の16進。
  digest(bytes: ArrayBuffer): Promise<string>;
};

export type PartsCache = {
  // 最新の版の、組(group)のファイルを取得し、全て取れたら切り替える。取れなければ投げ、使っている版は変えない。
  prepare(group: string): Promise<void>;
  // 部品のパス(一覧を含む)の応答。使える版が無い、またはその版のものでなければundefined。
  match(path: string): Promise<Response | undefined>;
};

const CACHE_PREFIX = "sheet-reading-";

const cacheNameOf = (version: string) => `${CACHE_PREFIX}${version}`;

export function createPartsCache(deps: PartsDeps): PartsCache {
  async function currentManifest(): Promise<PartsManifest | undefined> {
    for (const name of await deps.caches.keys()) {
      if (!name.startsWith(CACHE_PREFIX)) continue;
      const cache = await deps.caches.open(name);
      const manifest = await cache.match(MANIFEST_PATH);
      if (manifest) return (await manifest.json()) as PartsManifest;
    }
    return undefined;
  }

  return {
    async prepare(group) {
      const latestResponse = await deps.fetch(LATEST_PATH);
      if (!latestResponse.ok) throw new Error("部品の一覧を取得できません。");
      const latest = (await latestResponse.json()) as PartsManifest;
      const current = await currentManifest();
      if (current?.version === latest.version && current.fetched === group)
        return;
      const cache = await deps.caches.open(cacheNameOf(latest.version));
      const wanted = latest.files.filter(
        (f) => f.group === undefined || f.group === group,
      );
      for (const file of wanted) {
        const path = `${PARTS_BASE}/${latest.version}/${file.name}`;
        if (await cache.match(path)) continue;
        const response = await deps.fetch(path);
        if (!response.ok) throw new Error(`部品を取得できません: ${path}`);
        const body = await response.arrayBuffer();
        if (
          body.byteLength !== file.size ||
          (await deps.digest(body)) !== file.hash
        ) {
          throw new Error(`部品の内容が一覧と違います: ${path}`);
        }
        // 種類(JSのWorkerは、JSの種類でないと読み込めない)は、取得したままにする。
        await cache.put(
          path,
          new Response(body, {
            headers: {
              "Content-Type": response.headers.get("Content-Type") ?? "",
            },
          }),
        );
      }
      await cache.put(
        MANIFEST_PATH,
        Response.json({ ...latest, files: wanted, fetched: group }),
      );
      for (const name of await deps.caches.keys()) {
        if (
          name.startsWith(CACHE_PREFIX) &&
          name !== cacheNameOf(latest.version)
        ) {
          await deps.caches.delete(name);
        }
      }
    },
    async match(path) {
      const manifest = await currentManifest();
      if (!manifest) return undefined;
      const cache = await deps.caches.open(cacheNameOf(manifest.version));
      return cache.match(path);
    },
  };
}
