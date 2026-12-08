import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BusyButton } from "./busy-button";

function spinnerOf(container: HTMLElement) {
  return container.querySelector("svg.animate-spin");
}

describe("BusyButton", () => {
  it("処理中でなければ、押せる表示で、スピナーを出さない", () => {
    // Given

    // When
    const { container } = render(<BusyButton busy={false}>保存</BusyButton>);

    // Then
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
    expect(spinnerOf(container)).toBeNull();
  });

  it("処理中は、無効にしてスピナーを出し、押しても知らせない", async () => {
    // Given
    const onClick = vi.fn();
    const { container } = render(
      <BusyButton busy onClick={onClick}>
        保存
      </BusyButton>,
    );
    const button = screen.getByRole("button", { name: "保存" });

    // When
    await userEvent.click(button);

    // Then
    expect(button).toBeDisabled();
    expect(spinnerOf(container)).not.toBeNull();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("処理中でも、spinnerを偽にすればスピナーを出さない", () => {
    // Given

    // When
    const { container } = render(
      <BusyButton busy spinner={false}>
        保存
      </BusyButton>,
    );

    // Then
    expect(screen.getByRole("button")).toBeDisabled();
    expect(spinnerOf(container)).toBeNull();
  });

  it("処理中でなくても、spinnerを真にすればスピナーを出す", () => {
    // Given

    // When
    const { container } = render(
      <BusyButton busy={false} spinner>
        保存
      </BusyButton>,
    );

    // Then
    expect(spinnerOf(container)).not.toBeNull();
  });

  it("渡したclassNameとボタンの属性を引き継ぐ", () => {
    // Given

    // When
    render(
      <BusyButton busy={false} className="extra" data-testid="b">
        保存
      </BusyButton>,
    );

    // Then
    expect(screen.getByTestId("b")).toHaveClass("extra");
  });
});
