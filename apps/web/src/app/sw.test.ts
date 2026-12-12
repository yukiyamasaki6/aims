import type {
  PrecacheEntry,
  RouteHandlerCallback,
  RouteMatchCallbackOptions,
  SerwistOptions,
} from "serwist";
import { RegExpRoute } from "serwist";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Serwistはimport時にService Workerのイベントリスナー登録等の副作用を持つ外部パッケージのため、コンストラクタに渡された構成を捕捉するスタブに差し替える。キャッシュ戦略とルートの照合はserwistの実物を使う。
const sw = vi.hoisted(() => ({
  config: undefined as SerwistOptions | undefined,
  addEventListeners: vi.fn(),
  matchPrecache: vi.fn(),
}));
vi.mock("serwist", async (importOriginal) => ({
  ...(await importOriginal<typeof import("serwist")>()),
  Serwist: class {
    constructor(config: SerwistOptions) {
      sw.config = config;
    }
    addEventListeners = sw.addEventListeners;
    matchPrecache = sw.matchPrecache;
  },
}));

// ビルド時にserwistが注入するプリキャッシュ対象の一覧。
const MANIFEST: PrecacheEntry[] = [
  { url: "/rounds", revision: "abc123" },
  { url: "/_next/static/chunks/main.js", revision: null },
];

function config(): SerwistOptions {
  if (!sw.config) throw new Error("Serwistが構成されていません。");
  return sw.config;
}

function matchOptions(
  url: string,
  mode: RequestMode = "no-cors",
): RouteMatchCallbackOptions {
  const parsed = new URL(url, location.origin);
  return {
    url: parsed,
    request: { mode } as Request,
    sameOrigin: parsed.origin === location.origin,
    event: {} as ExtendableEvent,
  };
}

// serwistと同じく、runtimeCachingを先頭から照合し最初にマッチしたハンドラを返す。
function findHandler(url: string, mode: RequestMode = "no-cors") {
  const options = matchOptions(url, mode);
  return config().runtimeCaching?.find(({ matcher, handler }) =>
    matcher instanceof RegExp
      ? new RegExpRoute(matcher, handler).match(options)
      : typeof matcher === "function" && matcher(options),
  )?.handler;
}

// 枠のハンドラを直接呼ぶ。
async function handleFrame(url: string) {
  const handler = findHandler(url, "navigate") as RouteHandlerCallback;
  return handler(matchOptions(url, "navigate"));
}

beforeEach(() => {
  sw.matchPrecache.mockReset();
});

beforeAll(async () => {
  vi.stubGlobal("__SW_MANIFEST", MANIFEST);
  await import("./sw");
});

describe("sw", () => {
  it("ビルドが渡すプリキャッシュの一覧を受け取り、届いた版をすぐに有効にして、イベントの待受けを始める", () => {
    expect(config()).toMatchObject({
      precacheEntries: MANIFEST,
      skipWaiting: true,
      clientsClaim: true,
    });
    expect(sw.addEventListeners).toHaveBeenCalledOnce();
  });

  describe("ランタイムキャッシュ", () => {
    describe("画面の枠のナビゲーション", () => {
      // 枠の対応の詳細は、経路表の判定(routes.test.ts)が確かめる。
      it.each([
        ["/rounds?tab=1#top", "/rounds"],
        ["/rounds/abc", "/rounds/_"],
        ["/rounds/join?invite=0123456789AB", "/rounds/join"],
        ["/teams/join?invite=0123456789AB", "/teams/join"],
        ["/signin?returnTo=%2Frounds", "/signin"],
      ])("%sはプリキャッシュの%sを返す", async (url, framePath) => {
        // Given
        const frame = new Response("frame");
        sw.matchPrecache.mockResolvedValue(frame);

        // When
        const response = await handleFrame(url);

        // Then
        expect(response).toBe(frame);
        expect(sw.matchPrecache).toHaveBeenCalledWith(framePath);
      });

      it("枠のない画面のナビゲーションはどのルートにもマッチさせない", () => {
        // Given
        // When
        const handler = findHandler("/", "navigate");

        // Then
        expect(handler).toBeUndefined();
      });
    });

    describe("同一オリジンのその他のリクエスト", () => {
      it("枠のある画面のパスでも、ナビゲーションでないリクエストはどのルートにもマッチさせない", () => {
        // Given
        // When
        const handler = findHandler("/rounds/1?_rsc=abc");

        // Then
        expect(handler).toBeUndefined();
      });
    });
  });
});
