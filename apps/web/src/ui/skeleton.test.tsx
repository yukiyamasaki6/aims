import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Skeleton } from ".";

describe("Skeleton", () => {
  it("渡したクラスと属性を、そのまま付ける", () => {
    // Given

    // When
    render(<Skeleton className="h-4" data-testid="bone" />);

    // Then
    expect(screen.getByTestId("bone")).toHaveClass("h-4");
  });
});
