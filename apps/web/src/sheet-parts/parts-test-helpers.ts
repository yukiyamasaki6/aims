// 部品の取得の試験の準備。ブラウザのキャッシュの保存と、通信を、メモリ上の偽物にする。
import type { PartsDeps } from "./parts-cache";

export type FakeNetwork = {
  // パスごとの内容。無いパスは404。
  files: Map<string, string>;
  // 取得した順のパス。
  requested: string[];
  // このパスの取得を失敗させる。
  failOn: Set<string>;
};

class FakeCache {
  readonly entries = new Map<string, Response>();
  async put(request: string, response: Response) {
    this.entries.set(request, response.clone());
  }
  async match(request: string) {
    return this.entries.get(request)?.clone();
  }
}

export function createFakeParts(): {
  deps: PartsDeps;
  network: FakeNetwork;
  cacheNames(): string[];
  cachedPaths(name: string): string[];
} {
  const caches = new Map<string, FakeCache>();
  const network: FakeNetwork = {
    files: new Map(),
    requested: [],
    failOn: new Set(),
  };
  const deps: PartsDeps = {
    caches: {
      open: async (name: string) => {
        let cache = caches.get(name);
        if (!cache) {
          cache = new FakeCache();
          caches.set(name, cache);
        }
        return cache as unknown as Cache;
      },
      keys: async () => [...caches.keys()],
      delete: async (name: string) => caches.delete(name),
    },
    fetch: async (path: string) => {
      network.requested.push(path);
      const body = network.files.get(path);
      if (network.failOn.has(path) || body === undefined) {
        return new Response("", {
          status: network.failOn.has(path) ? 500 : 404,
        });
      }
      return new Response(body, {
        headers: { "Content-Type": "text/javascript" },
      });
    },
    digest: async (bytes: ArrayBuffer) => {
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(hash)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    },
  };
  return {
    deps,
    network,
    cacheNames: () => [...caches.keys()].sort(),
    cachedPaths: (name) => [...(caches.get(name)?.entries.keys() ?? [])].sort(),
  };
}

// 版の公開。部品の内容から一覧(latest.json)を作って、通信に置く。
export async function publish(
  network: FakeNetwork,
  version: string,
  files: Record<string, string>,
  digest: PartsDeps["digest"],
) {
  const entries = [];
  for (const [name, body] of Object.entries(files)) {
    network.files.set(`/sheet-reading/${version}/${name}`, body);
    entries.push({
      name,
      size: new TextEncoder().encode(body).byteLength,
      hash: await digest(new TextEncoder().encode(body).buffer as ArrayBuffer),
    });
  }
  network.files.set(
    "/sheet-reading/latest.json",
    JSON.stringify({ version, files: entries }),
  );
}
