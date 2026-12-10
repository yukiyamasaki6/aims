import { describe, expect, it } from "vitest";
import type { Notice } from "./notice";
import { notices } from "./notices";

// 型で止まらない形の誤り。publishedAtが日時として解釈できない・重複する、本文が空白だけ。
// 重要度と恒久性の誤りと欠落、本文と日時の欠落は、型検査が止める。
function shapeErrors(list: readonly Notice[]) {
  const stamps = list.map((n) => n.publishedAt);
  return {
    unparsable: stamps.filter((s) => Number.isNaN(Date.parse(s))),
    duplicated: stamps.filter((s, i) => stamps.indexOf(s) !== i),
    blank: list.filter((n) => n.body.trim() === "").map((n) => n.publishedAt),
  };
}

const notice = (publishedAt: string, body = "本文"): Notice => ({
  publishedAt,
  importance: "normal",
  persistence: "temporary",
  body,
});

describe("お知らせの形の検査", () => {
  it("解釈できない日時、重複する日時、空白だけの本文を、それぞれ見つける", () => {
    // Given
    const list = [
      notice("2026-12-01T09:00:00+09:00"),
      notice("12月1日"),
      notice("2026-12-01T09:00:00+09:00"),
      notice("2026-12-02T09:00:00+09:00", " \n"),
    ];

    // When
    const errors = shapeErrors(list);

    // Then
    expect(errors).toEqual({
      unparsable: ["12月1日"],
      duplicated: ["2026-12-01T09:00:00+09:00"],
      blank: ["2026-12-02T09:00:00+09:00"],
    });
  });
});

describe("notices", () => {
  it("型で止まらない誤りが無い: publishedAtが日時として解釈できて重複せず、本文が空白だけでない", () => {
    // Given
    // When
    const errors = shapeErrors(notices);

    // Then
    expect(errors).toEqual({ unparsable: [], duplicated: [], blank: [] });
  });
});
