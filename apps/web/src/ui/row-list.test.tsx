import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Row, RowList } from ".";

describe("RowList", () => {
  it("行の名と、その右の領域を、渡した順に並べる", () => {
    // Given

    // When
    render(
      <RowList>
        <Row name="メールアドレス">
          <span>a@example.com</span>
        </Row>
        <Row name="Google">
          <span>未連携</span>
        </Row>
      </RowList>,
    );

    // Then
    expect(screen.getByText("メールアドレス").parentElement).toHaveTextContent(
      "メールアドレスa@example.com",
    );
    expect(screen.getByText("Google").parentElement).toHaveTextContent(
      "Google未連携",
    );
  });
});
