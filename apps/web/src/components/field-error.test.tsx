import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { FieldError } from "./field-error";

const authText = translatorFor("auth");

function renderField(error: string | undefined) {
  render(
    <FieldError errorId="email-error" error={error}>
      {(aria) => <input aria-label="メールアドレス" {...aria} />}
    </FieldError>,
  );
  return screen.getByLabelText("メールアドレス");
}

describe("FieldError", () => {
  it("エラーが無ければ、入力欄は不正でなく、エラー文もない", () => {
    // Given

    // When
    const input = renderField(undefined);

    // Then
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("paragraph")).toBeNull();
  });

  it("エラーがあれば、入力欄を不正にしてエラー文のIDで結び、エラー文を表示する", () => {
    // Given

    // When
    const input = renderField(authText("fieldError.email.required"));

    // Then
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", "email-error");
    expect(
      screen.getByText(authText("fieldError.email.required")),
    ).toHaveAttribute("id", "email-error");
  });

  it("エラー文は、入力欄と同じ要素の中で、入力欄の後(欄の下)にある", () => {
    // Given

    // When
    const input = renderField(authText("fieldError.email.required"));

    // Then
    const message = screen.getByText(authText("fieldError.email.required"));
    expect(message.parentElement).toBe(input.parentElement);
    expect(
      input.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
