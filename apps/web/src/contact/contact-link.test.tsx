import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  bugBodyOf,
  createFakeContact,
  decodeMailto,
  FEATURE_REQUEST_BODY,
  SUPPORT_EMAIL,
} from "./contact-test-helpers";
import { ContactProvider, ContactSettings } from "./index";

// 件名と本文の定型は、設計「本文の定型」の文言自体の検証として直書きする。操作の名称は文言の一覧から得る。
const contactText = translatorFor("contact");
const BUG = contactText("bugAction");
const REQUEST = contactText("requestAction");

const PAGE_PATH = "/rounds/page-path-x";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function renderSettings(contact: ReturnType<typeof createFakeContact>) {
  render(
    <ContactProvider contact={contact}>
      <ContactSettings />
    </ContactProvider>,
    { wrapper: IntlTestProvider },
  );
}

describe("ContactSettings", () => {
  it("描画すると、「不具合報告」と「改善要望」の名前のbuttonが、それぞれ1つある", () => {
    // Given
    // When
    renderSettings(createFakeContact());

    // Then
    expect(screen.getAllByRole("button", { name: BUG })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: REQUEST })).toHaveLength(1);
  });

  it("ID・版・userAgentを返す取っ手で「不具合報告」を押すと、開くURLが1回渡され、件名と本文が定型と全文一致し、画面のパスが入らない", async () => {
    // Given
    const user = userEvent.setup();
    const contact = createFakeContact({
      accountId: "user-1",
      version: "abc1234",
      userAgent: "UA-x",
    });
    window.history.replaceState(null, "", PAGE_PATH);
    renderSettings(contact);

    // When
    await user.click(screen.getByRole("button", { name: BUG }));

    // Then
    expect(contact.opened).toHaveLength(1);
    expect(contact.opened[0]).toMatch(
      new RegExp(`^mailto:${SUPPORT_EMAIL}\\?`),
    );
    expect(decodeMailto(contact.opened[0])).toEqual({
      to: SUPPORT_EMAIL,
      subject: "【AIMS】不具合報告",
      body: bugBodyOf({
        version: "abc1234",
        userAgent: "UA-x",
        accountId: "user-1",
      }),
    });
  });

  it("読み出しが全て値を返す取っ手で「改善要望」を押すと、件名と本文が定型と全文一致し、自動で入る情報と画面のパスが入らない", async () => {
    // Given
    const user = userEvent.setup();
    const contact = createFakeContact({
      accountId: "user-1",
      version: "abc1234",
      userAgent: "UA-x",
    });
    window.history.replaceState(null, "", PAGE_PATH);
    renderSettings(contact);

    // When
    await user.click(screen.getByRole("button", { name: REQUEST }));

    // Then
    expect(contact.opened).toHaveLength(1);
    expect(decodeMailto(contact.opened[0])).toEqual({
      to: SUPPORT_EMAIL,
      subject: "【AIMS】改善要望",
      body: FEATURE_REQUEST_BODY,
    });
  });
});
