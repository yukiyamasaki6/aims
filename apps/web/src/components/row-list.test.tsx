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
  it("行の名と子を、この順に描く", () => {
    // Given

    // When
    const { container } = render(
      <Row name="招待コード">
        <span>ABC</span>
        <button type="button">発行</button>
      </Row>,
    );

    // Then
    expect(container.textContent).toBe("招待コードABC発行");
    expect(
      screen
        .getByText("招待コード")
        .compareDocumentPosition(screen.getByText("ABC")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
