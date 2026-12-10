import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Skeleton } from ".";

describe("Skeleton", () => {
  it("骨組みの見た目に、渡したクラスと属性を足す", () => {
    // Given

    // When
    render(<Skeleton className="h-4" data-testid="bone" />);

    // Then
    expect(screen.getByTestId("bone")).toHaveClass("skeleton", "h-4");
  });
});
