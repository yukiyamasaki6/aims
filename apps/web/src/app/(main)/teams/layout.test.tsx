import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import TeamsLayout from "./layout";

// ユーザー名の確認は別のテストで確かめるため、子を包む目印だけを描画するスタブにする。
vi.mock("@/features/teams/ui/user-name-gate", () => ({
  UserNameGate: ({ children }: { children: ReactNode }) => (
    <div data-testid="gate">{children}</div>
  ),
}));

describe("TeamsLayout", () => {
  it("配下の画面を、ユーザー名の確認で包んで描画する", () => {
    // Given

    // When
    render(
      <TeamsLayout>
        <p>配下の画面</p>
      </TeamsLayout>,
    );

    // Then
    expect(
      within(screen.getByTestId("gate")).getByText("配下の画面"),
    ).toBeInTheDocument();
  });
});
