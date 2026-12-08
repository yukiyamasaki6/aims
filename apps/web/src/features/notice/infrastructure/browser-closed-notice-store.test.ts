import { afterEach, describe, expect, it } from "vitest";
import { createBrowserClosedNoticeStore } from "./browser-closed-notice-store";

const KEY = "aims:closed-notices";
const A = "2026-12-01T09:00:00+09:00";
const B = "2026-12-02T09:00:00+09:00";

afterEach(() => {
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
});
