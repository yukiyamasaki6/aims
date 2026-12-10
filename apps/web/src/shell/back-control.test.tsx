import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BACK_CONTROL_CLASS, BackIcon } from ".";

describe("BackIcon", () => {
  it("戻る部品の外観のボタンの中で、読み上げに出ない左向きの矢印を描き、名前は呼び出し側の文字から得る", () => {
    // Given
    // When
    render(
      <button type="button" className={BACK_CONTROL_CLASS}>
        <BackIcon />
        <span className="sr-only">戻る</span>
      </button>,
    );

    // Then
    const button = screen.getByRole("button", { name: "戻る" });
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
