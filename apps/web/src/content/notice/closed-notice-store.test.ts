import { afterEach, describe, expect, it } from "vitest";
import { createStorage } from "@/storage";
import { createClosedNoticeStore } from "./closed-notice-store";

const KEY = "aims:closed-notices";
const A = "2026-12-01T09:00:00+09:00";
const B = "2026-12-02T09:00:00+09:00";

afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("createClosedNoticeStore", () => {
  it("一時は端末、恒久は利用の間に保存し、作り直したストアから読め、新しい利用では恒久だけ消える", () => {
    // Given
    const store = createClosedNoticeStore(createStorage());
    store.add("temporary", A);
    store.add("permanent", B);

    // When
    const sameUse = createClosedNoticeStore(createStorage()).read();
    window.sessionStorage.clear();
    const newUse = createClosedNoticeStore(createStorage()).read();

    // Then
    expect(sameUse).toEqual({
      temporary: new Set([A]),
      permanent: new Set([B]),
    });
    expect(window.localStorage.getItem(KEY)).toContain(A);
    expect(window.localStorage.getItem(KEY)).not.toContain(B);
    expect(newUse).toEqual({ temporary: new Set([A]), permanent: new Set() });
  });

  it("値は、閉じたお知らせのpublishedAtを重複なく並べたJSONの配列である(配布済みの端末の形)", () => {
    // Given
    window.localStorage.setItem(KEY, JSON.stringify([A]));
    const store = createClosedNoticeStore(createStorage());

    // When
    store.add("temporary", A);
    store.add("temporary", B);

    // Then
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "null")).toEqual([
      A,
      B,
    ]);
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });
});
