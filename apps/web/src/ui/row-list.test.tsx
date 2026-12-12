import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActionRowList, RowContent, RowList } from ".";

describe("RowContent", () => {
  it("名前、値、操作を順に表示する", () => {
    // Given

    // When
    render(
      <div>
        <RowContent name="メール" value="a@example.com" action="変更" />
      </div>,
    );

    // Then
    expect(screen.getByText("メール").parentElement).toHaveTextContent(
      "メールa@example.com変更",
    );
  });
});

describe("ActionRowList", () => {
  it("空の子を除き、描画する2つの子を順に行にする", () => {
    // Given

    // When
    const { container } = render(
      <ActionRowList>
        {[
          <span key="a">一行目</span>,
          false,
          null,
          <span key="b">二行目</span>,
        ]}
      </ActionRowList>,
    );

    // Then
    const list = container.firstElementChild as HTMLElement;
    expect(list.children).toHaveLength(2);
    expect(
      within(list.children[0] as HTMLElement).getByText("一行目"),
    ).toBeVisible();
    expect(
      within(list.children[1] as HTMLElement).getByText("二行目"),
    ).toBeVisible();
  });

  it("末尾がfalseの場合、描画する1つの子だけを行にする", () => {
    // Given

    // When
    const { container } = render(
      <ActionRowList>{[<span key="a">一行目</span>, false]}</ActionRowList>,
    );

    // Then
    expect(container.firstElementChild?.children).toHaveLength(1);
    expect(screen.getByText("一行目")).toBeVisible();
  });
});

describe("RowList", () => {
  it("表示専用の子を表示する", () => {
    // Given

    // When
    render(
      <RowList>
        <span>表示専用</span>
      </RowList>,
    );

    // Then
    expect(screen.getByText("表示専用")).toBeVisible();
  });
});
