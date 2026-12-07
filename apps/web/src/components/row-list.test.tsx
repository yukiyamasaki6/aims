import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Row, RowList } from "./row-list";

describe("RowList", () => {
  it("入れた行を、順に描く", () => {
    // Given

    // When
    render(
      <RowList>
        <p>1行目</p>
        <p>2行目</p>
        <p>3行目</p>
      </RowList>,
    );

    // Then
    expect(screen.getAllByText(/行目/).map((row) => row.textContent)).toEqual([
      "1行目",
      "2行目",
      "3行目",
    ]);
  });
});

describe("Row", () => {
  it("行の名と子を描く", () => {
    // Given

    // When
    render(
      <Row name="招待コード">
        <span>ABC</span>
        <button type="button">発行</button>
      </Row>,
    );

    // Then
    expect(screen.getByText("招待コード")).toBeInTheDocument();
    expect(screen.getByText("ABC")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "発行" })).toBeInTheDocument();
  });
});
