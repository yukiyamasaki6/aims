import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { TeamLoadState } from "./team-load-state";

const t = translatorFor("teams");
const ui = (node: React.ReactNode) =>
  render(node, { wrapper: IntlTestProvider });

describe("TeamLoadState", () => {
  it("読み込み中は、読み上げの箱の中に、読み込み中の読み上げと渡したスケルトンを出す", () => {
    // Given

    // When
    ui(
      <TeamLoadState
        status={null}
        loading={<div data-testid="skeleton" />}
        onRetry={() => {}}
      />,
    );

    // Then
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveTextContent(t("loading"));
    expect(status).toContainElement(screen.getByTestId("skeleton"));
  });

  it.each([
    ["failed", t("loadFailed")],
    ["offline", t("offline")],
  ] as const)(
    "%sのときは、文言と再試行を出し、スケルトンを出さない。再試行を押すと呼ぶ",
    async (status, text) => {
      // Given
      const user = userEvent.setup();
      const onRetry = vi.fn();
      ui(
        <TeamLoadState
          status={status}
          loading={<div data-testid="skeleton" />}
          onRetry={onRetry}
        />,
      );

      // When
      await user.click(screen.getByRole("button", { name: t("retry") }));

      // Then
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByTestId("skeleton")).toBeNull();
      expect(onRetry).toHaveBeenCalledTimes(1);
    },
  );
});
