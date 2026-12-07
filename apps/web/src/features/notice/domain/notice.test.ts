import { describe, expect, it } from "vitest";
import { closedKeysOf, type Notice, pickVisible } from "./notice";

// 本文に名前を入れ、順序の確認で読み取る。
const notice = (
  name: string,
  publishedAt: string,
  fields: Partial<Notice> = {},
): Notice => ({
  publishedAt,
  importance: "normal",
  persistence: "permanent",
  body: name,
  ...fields,
});
const keyOf = (notices: Notice[]) => (name: string) =>
  notices.find((n) => n.body === name)?.publishedAt ?? name;

describe("pickVisible", () => {
  it("重要が先、同じ重要度は発行日時(表記が違っても時刻)の新しい順、同時刻は記述順に選び、閉じたものは除き、全て閉じると何も選ばない", () => {
    // Given
    // 文字列の辞書順では逆になる表記の組(i1とi2)と、同じ時刻の別表記(n2とn3)を含む。
    const important = { importance: "important" } as const;
    const notices = [
      notice("n2", "2026-12-03T00:00:00Z"),
      notice("i1", "2026-12-02T09:00:00+09:00", important),
      notice("n1", "2026-12-05T00:00:00Z"),
      notice("i2", "2026-12-02T00:30:00Z", important),
      notice("n3", "2026-12-03T09:00:00+09:00"),
    ];
    const closing = ["i2", "i1", "n1", "n2", "n3"];

    // When
    const firsts = [0, 1, 2, 3, 4, 5].map(
      (count) =>
        pickVisible(
          notices,
          new Set(closing.slice(0, count).map(keyOf(notices))),
        )?.body ?? null,
    );

    // Then
    expect(firsts).toEqual(["i2", "i1", "n1", "n2", "n3", null]);
  });
});

describe("closedKeysOf", () => {
  it("保存した集合は、そのお知らせの恒久性に合う方の保存にあるものだけを閉じたものにする", () => {
    // Given
    const notices = [
      notice("A", "tA", { persistence: "temporary" }),
      notice("B", "tB", { persistence: "permanent" }),
    ];
    const both = new Set(["tA", "tB"]);
    const none = new Set<string>();

    // When
    const inTemporary = closedKeysOf(notices, {
      temporary: both,
      permanent: none,
    });
    const inPermanent = closedKeysOf(notices, {
      temporary: none,
      permanent: both,
    });

    // Then
    expect([...inTemporary]).toEqual(["tA"]);
    expect([...inPermanent]).toEqual(["tB"]);
  });
});
