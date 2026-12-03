import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FloatingActionLink } from "./floating-action-link";

describe("FloatingActionLink", () => {
  it("hrefを持つリンクで、名前は表示の文字から得て、アイコンは読み上げに出さない", () => {
    // Given

    // When
    render(
      <FloatingActionLink href="/teams/new">チームに参加</FloatingActionLink>,
    );

    // Then
    const link = screen.getByRole("link", { name: "チームに参加" });
    expect(link).toHaveAttribute("href", "/teams/new");
    expect(link).not.toHaveAttribute("aria-label");
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("渡した属性を、そのままリンクに付ける", () => {
    // Given

    // When
    render(
      <FloatingActionLink
        href="/rounds/new"
        data-testid="fab"
        data-hydrated="true"
      >
        ラウンドを開始
      </FloatingActionLink>,
    );

    // Then
    const link = screen.getByTestId("fab");
    expect(link).toHaveAttribute("data-hydrated", "true");
    expect(link).toHaveAttribute("href", "/rounds/new");
  });
});
