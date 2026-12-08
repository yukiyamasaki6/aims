import type {
  PrecacheEntry,
  RouteHandlerCallback,
  RouteMatchCallbackOptions,
  SerwistOptions,
} from "serwist";
import { RegExpRoute } from "serwist";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_PATHS, shellUrlOf } from "@/routes";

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
  { url: "/__shell/rounds", revision: "abc123" },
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
  describe("ランタイムキャッシュ", () => {
    describe("画面の枠のナビゲーション", () => {
      it.each([
        ["/rounds", "/__shell/rounds"],
        ["/rounds?tab=1#top", "/__shell/rounds"],
        ["/rounds/new", "/__shell/rounds/new"],
        ["/rounds/6f1c2f3e-0000-4000-8000-000000000000", "/__shell/rounds/_"],
        ["/rounds/abc", "/__shell/rounds/_"],
        ["/teams", "/__shell/teams"],
        ["/teams/new", "/__shell/teams/new"],
        ["/teams/123e4567-e89b-12d3-a456-426614174000", "/__shell/teams/_"],
      ])("%sはプリキャッシュの%sを返す", async (url, frameUrl) => {
        // Given
        const frame = new Response("frame");
        sw.matchPrecache.mockResolvedValue(frame);

        // When
        const response = await handleFrame(url);

        // Then
        expect(response).toBe(frame);
        expect(sw.matchPrecache).toHaveBeenCalledWith(frameUrl);
      });

      it.each(FRAME_PATHS)(
        "枠の経路%sは、経路から導いた枠をプリキャッシュから返す",
        async (path) => {
          // Given
          const frame = new Response("frame");
          sw.matchPrecache.mockResolvedValue(frame);

          // When
          const response = await handleFrame(path);

          // Then
          expect(response).toBe(frame);
          expect(sw.matchPrecache).toHaveBeenCalledWith(shellUrlOf(path));
        },
      );

      it.each([
        "/",
        "/signin",
        "/rounds/",
        "/rounds/1/edit",
        "/roundsx",
        "/settings",
        "/settings/x",
        "/settingsx",
        "/settings/",
        "/settings/email",
        "/settings/password",
        "/settings/delete-account",
        "/settings/email/",
        "/settings/emailx",
      ])("枠のない%sのナビゲーションはどのルートにもマッチさせない", (url) => {
        // Given
        // When
        const handler = findHandler(url, "navigate");

        // Then
        expect(handler).toBeUndefined();
      });
    });

    describe("同一オリジンのその他のリクエスト", () => {
      it.each(["/rounds/1?_rsc=abc", "/api/rounds", "/sw.js"])(
        "%sはどのルートにもマッチさせない",
        (url) => {
          // Given
          // When
          const handler = findHandler(url);

          // Then
          expect(handler).toBeUndefined();
        },
      );
    });

    describe("クロスオリジンのリクエスト", () => {
      it.each([
        "https://challenges.cloudflare.com/turnstile/v0/api.js",
        "https://fonts.example.com/geist.woff2",
        "https://example.supabase.co/auth/v1/user",
      ])("%sはどのルートにもマッチさせない", (url) => {
        // Given
        // When
        const handler = findHandler(url);

        // Then
        expect(handler).toBeUndefined();
      });
    });
  });
});
