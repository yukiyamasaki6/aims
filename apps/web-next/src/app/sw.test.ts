import type { PrecacheEntry, SerwistOptions } from "serwist";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Serwistはimport時にService Workerのイベントリスナー登録等の副作用を持つ外部パッケージのため、コンストラクタに渡された構成を捕捉するスタブに差し替える。
const sw = vi.hoisted(() => ({
  config: undefined as SerwistOptions | undefined,
  addEventListeners: vi.fn(),
}));
vi.mock("serwist", () => ({
  Serwist: class {
    constructor(config: SerwistOptions) {
      sw.config = config;
    }
    addEventListeners = sw.addEventListeners;
  },
}));

// ビルド時にserwistが注入するプリキャッシュ対象の一覧。
const MANIFEST: PrecacheEntry[] = [
  { url: "/rounds", revision: "abc123" },
  { url: "/_next/static/chunks/main.js", revision: null },
];

describe("Service Worker", () => {
  beforeAll(async () => {
    vi.stubGlobal("__SW_MANIFEST", MANIFEST);
    await import("./sw");
  });

  it("ビルドが渡すプリキャッシュの一覧を受け取り、イベントの待受けを始める", () => {
    expect(sw.config).toEqual({ precacheEntries: MANIFEST });
    expect(sw.addEventListeners).toHaveBeenCalledOnce();
  });
});
