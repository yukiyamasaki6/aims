import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserClosedNoticeStore } from "./browser-closed-notice-store";

const KEY = "aims:closed-notices";
const A = "2026-12-01T09:00:00+09:00";
const B = "2026-12-02T09:00:00+09:00";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("createBrowserClosedNoticeStore", () => {
  it("一時は端末、恒久は利用の間に保存し、作り直したストアから読め、新しい利用では恒久だけ消える", () => {
    // Given
    const store = createBrowserClosedNoticeStore();
    store.add("temporary", A);
    store.add("permanent", B);

    // When
    const sameUse = createBrowserClosedNoticeStore().read();
    window.sessionStorage.clear();
    const newUse = createBrowserClosedNoticeStore().read();

    // Then
    expect(sameUse).toEqual({
      temporary: new Set([A]),
      permanent: new Set([B]),
    });
    expect(window.localStorage.getItem(KEY)).toContain(A);
    expect(window.localStorage.getItem(KEY)).not.toContain(B);
    expect(newUse).toEqual({ temporary: new Set([A]), permanent: new Set() });
  });

  it.each([
    { stored: "JSONでない", value: "{" },
    { stored: "配列でない", value: '{"a": 1}' },
  ])("保存値が$storedときは、空として読み、追加でも投げない", ({ value }) => {
    // Given
    window.localStorage.setItem(KEY, value);
    window.sessionStorage.setItem(KEY, value);
    const store = createBrowserClosedNoticeStore();

    // When
    const result = store.read();
    const add = () => {
      store.add("temporary", A);
      store.add("permanent", B);
    };

    // Then
    expect(result).toEqual({ temporary: new Set(), permanent: new Set() });
    expect(add).not.toThrow();
  });

  it.each([
    { unusable: "localStorage", persistence: "temporary", other: "permanent" },
    {
      unusable: "sessionStorage",
      persistence: "permanent",
      other: "temporary",
    },
  ] as const)(
    "$unusableが使えないときは、その保存だけ空として読み、追加でも投げず、もう一方は使える",
    ({ unusable, persistence, other }) => {
      // Given
      const denied = () => {
        throw new Error("denied");
      };
      vi.spyOn(window, unusable, "get").mockReturnValue({
        getItem: denied,
        setItem: denied,
      } as unknown as Storage);
      const store = createBrowserClosedNoticeStore();

      // When
      const add = () => {
        store.add(persistence, A);
        store.add(other, B);
      };
      expect(add).not.toThrow();
      const result = store.read();

      // Then
      expect(result[persistence]).toEqual(new Set());
      expect(result[other]).toEqual(new Set([B]));
    },
  );
});
