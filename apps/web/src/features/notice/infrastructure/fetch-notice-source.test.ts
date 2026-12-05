import { afterEach, describe, expect, it, vi } from "vitest";
import { createFetchNoticeSource } from "./fetch-notice-source";

const PATH = "/notice.json";
const DOCUMENT = JSON.stringify({
  notice: { body: "停止中です。", publishedAt: "2026-12-01T09:00:00+09:00" },
});

// 配信元との通信は外部の境界のため、fetchを差し替える。
function stubFetch(respond: () => Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(respond);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createFetchNoticeSource", () => {
  it("指定した文書を、呼ぶたびにキャッシュを使わずに読み、告知を返す", async () => {
    // Given
    const fetch = stubFetch(async () => new Response(DOCUMENT));
    const source = createFetchNoticeSource(PATH);

    // When
    const first = await source.read();
    const second = await source.read();

    // Then
    expect(first).toEqual({
      body: "停止中です。",
      publishedAt: Date.UTC(2026, 11, 1, 0, 0),
    });
    expect(second).toEqual(first);
    expect(fetch.mock.calls).toEqual([
      [PATH, { cache: "no-store" }],
      [PATH, { cache: "no-store" }],
    ]);
  });

  it.each([
    {
      failure: "HTTPの失敗(本文は告知の形)",
      respond: async () => new Response(DOCUMENT, { status: 404 }),
    },
    {
      failure: "通信の失敗",
      respond: async (): Promise<Response> => {
        throw new TypeError("Failed to fetch");
      },
    },
    {
      failure: "JSONとして解釈できない本文",
      respond: async () => new Response('{"notice": '),
    },
  ])("$failureは、投げずに告知なしを返す", async ({ respond }) => {
    // Given
    stubFetch(respond);

    // When
    const result = await createFetchNoticeSource(PATH).read();

    // Then
    expect(result).toBeNull();
  });
});
