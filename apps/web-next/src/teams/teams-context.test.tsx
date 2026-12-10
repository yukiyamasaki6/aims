import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { TeamsScreen } from "./teams-screen";

describe("TeamsProvider", () => {
  it("提供の外でチームの画面を描くと、投げる", () => {
    // Given
    // Reactが描画中の例外を出力するため、出力を止める。
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const draw = () => render(<TeamsScreen />, { wrapper: IntlTestProvider });

    // Then
    expect(draw).toThrow("TeamsProvider がありません。");
    vi.restoreAllMocks();
  });
});
