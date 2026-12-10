import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionHeading } from ".";

describe("SectionHeading", () => {
  it("渡した文字を、区画の見出しとして出す", () => {
    // Given

    // When
    render(<SectionHeading>メンバー</SectionHeading>);

    // Then
    expect(
      screen.getByRole("heading", { level: 2, name: "メンバー" }),
    ).toBeInTheDocument();
  });
});
