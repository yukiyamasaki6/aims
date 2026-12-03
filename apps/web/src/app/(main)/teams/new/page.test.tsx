import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import NewTeamPage from "./page";

// 取得と表示は別のテストで確かめるため、画面の部品は目印だけを描画するスタブにする。
vi.mock("@/features/teams/ui/team-add-screen", () => ({
  TeamAddScreen: () => <div data-testid="team-add-screen" />,
}));

describe("NewTeamPage", () => {
  it("取得を伴わず、チームの追加の画面だけを描画する", () => {
    // Given

    // When
    const { container } = render(<NewTeamPage />, {
      wrapper: IntlTestProvider,
    });

    // Then
    expect(screen.getByTestId("team-add-screen")).toBeInTheDocument();
    expect(container.children).toHaveLength(1);
  });
});
