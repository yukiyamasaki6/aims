import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { INSTALL_PROMPT_SCRIPT } from "@/introduction";
import { SIGNED_IN_MARK_SCRIPT } from "@/session";
import { AUDIENCE_GATE_STYLE } from "./audience-gate";
import RootLayout from "./layout";

// geistのフォントはNext.jsのコンパイラによる変換を前提とし、Vitest上では実行できないため境界としてモックする。
vi.mock("geist/font/sans", () => ({
  GeistSans: { variable: "geist-sans-variable" },
}));

// Next.jsの実行時の外ではパスを読み出せないため、境界としてモックする。
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

describe("RootLayout", () => {
  it("子要素を、日本語の文書の本文に描き、本文より前に、描く前の判定とインストールの確認を受け取るスクリプトと、スタイルを置く", () => {
    // Given
    const children = <p>子要素</p>;

    // When
    const html = renderToStaticMarkup(<RootLayout>{children}</RootLayout>);

    // Then
    const document = new DOMParser().parseFromString(html, "text/html");
    expect(document.documentElement.lang).toBe("ja");
    expect(document.body.textContent).toContain("子要素");
    const scripts = [...document.head.querySelectorAll("script")].map(
      (script) => script.textContent,
    );
    expect(scripts).toContain(SIGNED_IN_MARK_SCRIPT);
    expect(scripts).toContain(INSTALL_PROMPT_SCRIPT);
    expect(document.head.querySelector("style")?.textContent).toBe(
      AUDIENCE_GATE_STYLE,
    );
  });
});
