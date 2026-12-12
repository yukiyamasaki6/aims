import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { HOME_PATH } from "@/routes";
import PublicLayout from "./layout";

const legalText = translatorFor("legal");
const sharedText = translatorFor("shared");

describe("PublicLayout", () => {
  it("紹介画面へのロゴのリンクだけのヘッダー、画面、利用規約とプライバシーポリシーへのリンクを持つフッターを表示する", () => {
    // Given
    // When
    render(
      <PublicLayout>
        <main>画面</main>
      </PublicLayout>,
      { wrapper: IntlTestProvider },
    );

    // Then
    const header = within(screen.getByRole("banner"));
    expect(header.getAllByRole("link")).toHaveLength(1);
    expect(
      header.getByRole("link", { name: sharedText("logoAlt") }),
    ).toHaveAttribute("href", HOME_PATH);
    expect(screen.getByRole("main")).toHaveTextContent("画面");
    const footer = within(screen.getByRole("contentinfo"));
    expect(
      footer.getByRole("link", { name: legalText("terms") }),
    ).toBeInTheDocument();
    expect(
      footer.getByRole("link", { name: legalText("privacy") }),
    ).toBeInTheDocument();
  });
});
