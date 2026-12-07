import type { DeletionLogBucket } from "./account-deletion-log";

export type MemoryBucket = DeletionLogBucket & {
  objects: Map<string, string | Uint8Array>;
  failHead: boolean;
  // この接頭辞で始まるキーへの書込みを失敗させる。nullなら失敗させない。
  failPutPrefix: string | null;
};

// R2の代役。置いたものを受け取った値のまま保持し、head・putの失敗を再現できる。
export function createMemoryBucket(): MemoryBucket {
  const bucket: MemoryBucket = {
    objects: new Map(),
    failHead: false,
    failPutPrefix: null,
    async head(key) {
      if (bucket.failHead) {
        throw new Error("head failed");
      }
      return bucket.objects.has(key) ? { key } : null;
    },
    async put(key, value) {
      if (
        bucket.failPutPrefix !== null &&
        key.startsWith(bucket.failPutPrefix)
      ) {
        throw new Error("put failed");
      }
      bucket.objects.set(key, value);
    },
  };
  return bucket;
}
