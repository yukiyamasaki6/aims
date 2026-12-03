import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionHeading } from "./section-heading";

describe("SectionHeading", () => {
  it("子を持つh2を描き、渡したidをそのまま付ける", () => {
    // Given

    // When
    render(<SectionHeading id="heading">ユーザー名</SectionHeading>);

    // Then
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("ユーザー名");
    expect(heading).toHaveAttribute("id", "heading");
  });

  it("idを省くと、idを付けない", () => {
    // Given

    // When
    render(<SectionHeading>ユーザー名</SectionHeading>);

    // Then
    expect(screen.getByRole("heading", { level: 2 })).not.toHaveAttribute("id");
  });

  it("aria-labelledbyで指した区画が、見出しを名前に持つ", () => {
    // Given

    // When
    render(
      <section aria-labelledby="heading">
        <SectionHeading id="heading">参加中のチーム</SectionHeading>
      </section>,
    );

    // Then
    expect(
      screen.getByRole("region", { name: "参加中のチーム" }),
    ).toBeInTheDocument();
  });
});
