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
// 写真の認識の部品の取得と配信は、`sheet-parts`の偽物に差し替える。
const parts = vi.hoisted(() => ({
  prepare: vi.fn(async () => {}),
  match: vi.fn(),
}));
vi.mock("@/sheet-parts", () => ({
  PARTS_BASE: "/sheet-reading",
  LATEST_PATH: "/sheet-reading/latest.json",
  PREPARE_MESSAGE: "sheet-parts:prepare",
  createBrowserPartsCache: () => parts,
}));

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

  describe("写真の認識の部品の取得の要求", () => {
    function send(data: unknown) {
      const waitUntil = vi.fn();
      const event = Object.assign(new MessageEvent("message", { data }), {
        waitUntil,
      });
      self.dispatchEvent(event);
      return waitUntil;
    }

    it("組を指した要求を受けたら、その組の部品を取得する", () => {
      // Given
      parts.prepare.mockClear();

      // When
      const waitUntil = send({ type: "sheet-parts:prepare", group: "fp32" });

      // Then
      expect(parts.prepare).toHaveBeenCalledWith("fp32");
      expect(waitUntil).toHaveBeenCalledOnce();
    });

    it("組のない要求と、別の種類のメッセージでは、取得しない", () => {
      // Given
      parts.prepare.mockClear();

      // When
      send({ type: "sheet-parts:prepare" });
      send({ type: "other", group: "fp32" });

      // Then
      expect(parts.prepare).not.toHaveBeenCalled();
    });
  });

  describe("ランタイムキャッシュ", () => {
    describe("画面の枠のナビゲーション", () => {
      // 枠の対応の詳細は、経路表の判定(routes.test.ts)が確かめる。
      it.each([
        ["/rounds?tab=1#top", "/rounds"],
        ["/rounds/abc", "/rounds/_"],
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

    describe("写真の認識の部品", () => {
      it("部品のパスのリクエストには、取得済みの部品を返す", async () => {
        // Given
        const stored = new Response("model");
        parts.match.mockResolvedValue(stored);
        const handler = findHandler(
          "/sheet-reading/v1/model.onnx",
        ) as RouteHandlerCallback;

        // When
        const response = await handler(
          matchOptions("/sheet-reading/v1/model.onnx"),
        );

        // Then
        expect(response).toBe(stored);
        expect(parts.match).toHaveBeenCalledWith(
          "/sheet-reading/v1/model.onnx",
        );
      });

      it("取得し終えていない部品は、404で応える(準備中)", async () => {
        // Given
        parts.match.mockResolvedValue(undefined);
        const handler = findHandler(
          "/sheet-reading/manifest.json",
        ) as RouteHandlerCallback;

        // When
        const response = await handler(
          matchOptions("/sheet-reading/manifest.json"),
        );

        // Then
        expect(response).toMatchObject({ status: 404 });
      });

      it("最新の版の一覧(latest.json)は、Service Workerが応えず、通信で取得する", () => {
        // Given
        // When
        const handler = findHandler("/sheet-reading/latest.json");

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
