import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScreenFrame } from ".";
import { ScreenMenuProvider } from "./screen-frame";

const menu = <button type="button">メニュー</button>;

describe("ScreenFrame", () => {
  it("titleを渡すと、名前がtitleのレベル1の見出しが1つ出る", () => {
    // Given
    // When
    render(
      <ScreenFrame title="ホーム">
        <p>本文</p>
      </ScreenFrame>,
    );

    // Then
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "ホーム" }),
    ).toBeInTheDocument();
  });

  it("titleに要素を渡すと、その要素がレベル1の見出しの中に出る", () => {
    // Given
    // When
    render(
      <ScreenFrame title={<button type="button">ラウンド名</button>}>
        <p>本文</p>
      </ScreenFrame>,
    );

    // Then
    const heading = screen.getByRole("heading", { level: 1 });
    expect(
      within(heading).getByRole("button", { name: "ラウンド名" }),
    ).toBeInTheDocument();
  });

  it("titleが無いと、見出しは出ない", () => {
    // Given
    // When
    render(
      <ScreenFrame>
        <p>本文</p>
      </ScreenFrame>,
    );

    // Then
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("leading・trailing・childrenを描き、leadingとtrailingはヘッダーの中、childrenはヘッダーの外に置く", () => {
    // Given
    // When
    render(
      <ScreenFrame
        title="ホーム"
        leading={<span>先頭</span>}
        trailing={<span>末尾</span>}
      >
        <p>本文</p>
      </ScreenFrame>,
    );

    // Then
    expect(screen.getByText("先頭").closest("header")).not.toBeNull();
    expect(screen.getByText("末尾").closest("header")).not.toBeNull();
    expect(screen.getByText("本文").closest("header")).toBeNull();
  });

  it.each([
    [undefined, true],
    [false, false],
  ])("dividerが%sのとき、ヘッダーの下線の有無は%s", (divider, shown) => {
    // Given
    // When
    render(
      <ScreenFrame title="ホーム" divider={divider}>
        <p>本文</p>
      </ScreenFrame>,
    );

    // Then
    expect(screen.getByRole("banner").classList.contains("border-b")).toBe(
      shown,
    );
  });

  it("ScreenMenuProviderの中では、メニュー部品を出す", () => {
    // Given
    // When
    render(
      <ScreenMenuProvider menu={menu}>
        <ScreenFrame title="ホーム">
          <p>本文</p>
        </ScreenFrame>
      </ScreenMenuProvider>,
    );

    // Then
    expect(
      screen.getByRole("button", { name: "メニュー" }),
    ).toBeInTheDocument();
  });

  it("ScreenMenuProviderの外では、メニュー部品を出さない", () => {
    // Given
    // When
    render(
      <ScreenFrame title="ホーム">
        <p>本文</p>
      </ScreenFrame>,
    );

    // Then
    expect(screen.queryByRole("button")).toBeNull();
  });
});
