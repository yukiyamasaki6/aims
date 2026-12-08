import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionHeading } from "./section-heading";

describe("SectionHeading", () => {
  it("子を持つh2を描く", () => {
    // Given

    // When
    render(<SectionHeading>ユーザー名</SectionHeading>);

    // Then
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "ユーザー名",
    );
  });
});
