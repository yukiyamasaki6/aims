import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FetchState } from ".";

const sharedText = translatorFor("shared");

describe("FetchState", () => {
  describe("正常系", () => {
    it("loadingのとき、渡した骨組みを取得中の表示にする", () => {
      // Given
      // When
      render(
        <FetchState
          view={{ status: "loading" }}
          onRetry={vi.fn()}
          loading={<div data-testid="custom-skeleton" />}
        />,
        { wrapper: IntlTestProvider },
      );

      // Then
      expect(screen.getByRole("status")).toContainElement(
        screen.getByTestId("custom-skeleton"),
      );
    });

    it("offlineのとき、「ネットワークに接続されていません」をalertにせずに表示し、再試行ボタンを表示する", () => {
      // Given
      // When
      render(
        <FetchState
          view={{ status: "offline" }}
          onRetry={vi.fn()}
          loading={null}
        />,
        {
          wrapper: IntlTestProvider,
        },
      );

      // Then
      expect(screen.getByText(sharedText("fetchOffline"))).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      ).toBeInTheDocument();
    });

    it("offlineのとき、再試行を押すとonRetryを呼ぶ", async () => {
      // Given
      const onRetry = vi.fn();
      render(
        <FetchState
          view={{ status: "offline" }}
          onRetry={onRetry}
          loading={null}
        />,
        {
          wrapper: IntlTestProvider,
        },
      );

      // When
      await userEvent.click(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      );

      // Then
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it("errorのとき、取得の失敗の文言をalertで表示し、再試行ボタンを表示する", () => {
      // Given
      // When
      render(
        <FetchState
          view={{ status: "error" }}
          onRetry={vi.fn()}
          loading={null}
        />,
        { wrapper: IntlTestProvider },
      );

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        sharedText("fetchFailed"),
      );
      expect(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      ).toBeInTheDocument();
    });
  });
});
