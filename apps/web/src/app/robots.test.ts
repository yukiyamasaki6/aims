import { describe, expect, it } from "vitest";
import robots from "./robots";

describe("robots.txt", () => {
  it("全てのクローラに全体を許可し、拒否と個別の規則を持たず、サイトマップの絶対URLを示す", () => {
    // Given

    // When
    const result = robots();

    // Then
    expect(result).toEqual({
      rules: { userAgent: "*", allow: "/" },
      sitemap: "https://aims-archery.com/sitemap.xml",
    });
  });
});
