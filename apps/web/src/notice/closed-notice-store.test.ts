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

  it.each([
    ["temporary", () => window.localStorage],
    ["permanent", () => window.sessionStorage],
  ] as const)(
    "%sの保存がJSONでないときは、その閉じたお知らせを無いものとして読み、その置き場の保存を消す",
    (persistence, area) => {
      // Given
      area().setItem(KEY, "{broken");
      const store = createClosedNoticeStore(createStorage());

      // When
      const closed = store.read();

      // Then
      expect([...closed[persistence]]).toEqual([]);
      expect(area().getItem(KEY)).toBeNull();
    },
  );
});
