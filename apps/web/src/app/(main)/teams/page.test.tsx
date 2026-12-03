import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import TeamsPage from "./page";

// 取得と表示は別のテストで確かめるため、画面の部品は目印だけを描画するスタブにする。
vi.mock("@/features/teams/ui/teams-screen", () => ({
  TeamsScreen: () => <div data-testid="teams-screen" />,
}));

describe("TeamsPage", () => {
  it("取得を伴わず、チームの一覧の画面だけを描画する", () => {
    // Given

    // When
    const { container } = render(<TeamsPage />, { wrapper: IntlTestProvider });

    // Then
    expect(screen.getByTestId("teams-screen")).toBeInTheDocument();
    expect(container.children).toHaveLength(1);
  });
});
