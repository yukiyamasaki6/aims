import { describe, expect, it, vi } from "vitest";
import RootLayout, { metadata, viewport } from "./layout";
import { RootClientEntry } from "./root-client-entry";

// geistのフォントはNext.jsのコンパイラによる変換を前提とし、Vitest上では実行できないため境界としてモックする。
vi.mock("geist/font/sans", () => ({
  GeistSans: { variable: "geist-sans-variable" },
}));

describe("RootLayout", () => {
  // <html>・<body>はテスト用のコンテナ（div）の中に描画できないため、返される要素ツリーを検査する。
  it("子要素を、日本語の文書のbodyの中で、起動地点の入口に包む", () => {
    // Given
    const children = <p>子要素</p>;

    // When
    const html = RootLayout({ children });

    // Then
    expect(html.props.lang).toBe("ja");
    expect(html.props.className).toBe("geist-sans-variable");
    const entry = html.props.children.props.children;
    expect(entry.type).toBe(RootClientEntry);
    expect(entry.props.children).toBe(children);
  });

  it("文書の題と説明は、文言の一覧から解決する", () => {
    expect(metadata).toEqual({
      title: "AIMS",
      description: "AIMS Web Application",
    });
    expect(viewport).toEqual({ interactiveWidget: "resizes-visual" });
  });
});
