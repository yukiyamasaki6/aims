import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import TeamPage, { generateStaticParams } from "./page";

// 取得と表示は別のテストで確かめるため、画面の部品は目印だけを描画するスタブにする。
vi.mock("@/features/teams/ui/team-screen", () => ({
  TeamScreen: () => <div data-testid="team-screen" />,
}));

describe("TeamPage", () => {
  it("取得を伴わず、チームの画面だけを描画する", () => {
    // Given

    // When
    const { container } = render(<TeamPage />, { wrapper: IntlTestProvider });

    // Then
    expect(screen.getByTestId("team-screen")).toBeInTheDocument();
    expect(container.children).toHaveLength(1);
  });

  it("静的な枠にするため、プレースホルダーのIDだけをプリレンダー対象にする", () => {
    // Given

    // When
    const params = generateStaticParams();

    // Then
    expect(params).toEqual([{ id: "_" }]);
  });
});
