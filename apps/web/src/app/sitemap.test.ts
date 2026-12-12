import { describe, expect, it } from "vitest";
import sitemap from "./sitemap";

describe("サイトマップ", () => {
  it("紹介画面、利用規約、プライバシーポリシーの絶対URLだけを、この順に持つ", () => {
    // Given

    // When
    const result = sitemap();

    // Then
    // 掲載対象が欠けても増えても失敗するよう、一覧の定数から組み立てずに直接書く。
    expect(result).toStrictEqual([
      { url: "https://aims-archery.com/" },
      { url: "https://aims-archery.com/terms" },
      { url: "https://aims-archery.com/privacy" },
    ]);
  });
});
