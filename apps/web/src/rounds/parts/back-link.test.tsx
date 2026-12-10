import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_HISTORY_RETURN_PATH, ROUNDS_PATH } from "@/routes";
import { BackLink } from "./back-link";

const t = translatorFor("rounds");

describe("BackLink", () => {
  it.each([
    ["home", ROUNDS_PATH],
    ["history", ROUNDS_HISTORY_RETURN_PATH],
  ] as const)(
    "遷移元%sへ戻る、「戻る」という名前のリンクである",
    (origin, href) => {
      // Given
      // When
      render(<BackLink origin={origin} />, { wrapper: IntlTestProvider });

      // Then
      expect(screen.getByRole("link", { name: t("back") })).toHaveAttribute(
        "href",
        href,
      );
    },
  );
});
