import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FetchState } from ".";

const sharedText = translatorFor("shared");

describe("FetchState", () => {
  describe("正常系", () => {
    it("offlineのとき、「ネットワークに接続されていません」をalertにせずに表示し、再試行ボタンを表示する", () => {
      // Given
      // When
      render(
        <FetchState
          view={{ status: "offline" }}
          retrying={false}
          onRetry={vi.fn()}
        />,
        { wrapper: IntlTestProvider },
      );

      // Then
      expect(screen.getByText(sharedText("offline"))).toBeInTheDocument();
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
          retrying={false}
          onRetry={onRetry}
        />,
        { wrapper: IntlTestProvider },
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
          retrying={false}
          onRetry={vi.fn()}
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

    it("再試行中は、失敗の文を残し、再試行を押せない処理中にする", () => {
      // Given
      // When
      render(
        <FetchState view={{ status: "error" }} retrying onRetry={vi.fn()} />,
        { wrapper: IntlTestProvider },
      );

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent(
        sharedText("fetchFailed"),
      );
      expect(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      ).toBeDisabled();
    });
  });
});
