import { isValidElement } from "react";
import { describe, expect, it, vi } from "vitest";
import RootLayout from "./layout";
import { RootClientEntry } from "./root-client-entry";

// next/font/localはNext.jsのコンパイラによる変換を前提とし、Vitest上では実行できないため境界としてモックする。
vi.mock("geist/font/sans", () => ({
  GeistSans: { variable: "geist-sans-variable" },
}));

describe("RootLayout", () => {
  // <html>・<body>はテスト用のコンテナ（div）の中に描画できないため、返される要素ツリーを検査する。
  it("子要素を、bodyの中で起動地点の入口に包む", () => {
    // Given
    const children = <p>子要素</p>;

    // When
    const body = RootLayout({ children }).props.children;

    // Then
    const entry = body.props.children;
    expect(isValidElement(entry)).toBe(true);
    expect(entry.type).toBe(RootClientEntry);
    expect(entry.props.children).toBe(children);
  });
});
