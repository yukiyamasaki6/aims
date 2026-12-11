import { describe, expect, it } from "vitest";
import { type Notice, pickVisible } from "./notice";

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
// 名前を挙げたお知らせの発行日時の集合(閉じた状態の値)。
const keysOf = (notices: Notice[], names: string[]) =>
  new Set(
    notices.filter((n) => names.includes(n.body)).map((n) => n.publishedAt),
  );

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
        pickVisible(notices, {
          temporary: new Set(),
          permanent: keysOf(notices, closing.slice(0, count)),
        })?.body ?? null,
    );

    // Then
    expect(firsts).toEqual(["i2", "i1", "n1", "n2", "n3", null]);
  });
});

describe("pickVisible の閉じた状態", () => {
  it("保存した集合は、そのお知らせの恒久性に合う方の保存にあるものだけを閉じたものにする", () => {
    // Given
    const notices = [
      notice("A", "2026-12-02T00:00:00Z", { persistence: "temporary" }),
      notice("B", "2026-12-01T00:00:00Z", { persistence: "permanent" }),
    ];
    const both = new Set(notices.map((n) => n.publishedAt));
    const none = new Set<string>();

    // When
    const inTemporary = pickVisible(notices, {
      temporary: both,
      permanent: none,
    });
    const inPermanent = pickVisible(notices, {
      temporary: none,
      permanent: both,
    });

    // Then
    expect(inTemporary?.body).toBe("B");
    expect(inPermanent?.body).toBe("A");
  });
});
