import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FloatingActionLink } from ".";

describe("FloatingActionLink", () => {
  it("hrefを持つリンクで、名前は表示の文字から得る", () => {
    // Given

    // When
    render(
      <FloatingActionLink href="/teams/new">チームに参加</FloatingActionLink>,
    );

    // Then
    const link = screen.getByRole("link", { name: "チームに参加" });
    expect(link).toHaveAttribute("href", "/teams/new");
  });
});
