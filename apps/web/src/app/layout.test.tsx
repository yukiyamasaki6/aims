import { describe, expect, it, vi } from "vitest";
import { SIGNED_IN_MARK_SCRIPT } from "@/session";
import { AUDIENCE_GATE_STYLE } from "./audience-gate";
import RootLayout from "./layout";
import { RootClientEntry } from "./root-client-entry";

// geistのフォントはNext.jsのコンパイラによる変換を前提とし、Vitest上では実行できないため境界としてモックする。
vi.mock("geist/font/sans", () => ({
  GeistSans: { variable: "geist-sans-variable" },
}));

describe("RootLayout", () => {
  // <html>・<body>はテスト用のコンテナ（div）の中に描画できないため、返される要素ツリーを検査する。
  it("子要素を、日本語の文書のbodyの中で、起動地点の入口に包み、headに描く前の判定のスクリプトとスタイルを置く", () => {
    // Given
    const children = <p>子要素</p>;

    // When
    const html = RootLayout({ children });

    // Then
    expect(html.props.lang).toBe("ja");
    expect(html.props.className).toBe("geist-sans-variable");
    const [head, body] = html.props.children;
    const [script, style] = head.props.children;
    expect(script.type).toBe("script");
    expect(script.props.children).toBe(SIGNED_IN_MARK_SCRIPT);
    expect(style.type).toBe("style");
    expect(style.props.children).toBe(AUDIENCE_GATE_STYLE);
    const entry = body.props.children;
    expect(entry.type).toBe(RootClientEntry);
    expect(entry.props.children).toBe(children);
  });
});
