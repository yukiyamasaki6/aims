import { describe, expect, it } from "vitest";
import { contactMailUrl } from "./contact-mail";
import { decodeMailto, SUPPORT_EMAIL } from "./contact-test-helpers";

// 文言は引数で渡された文字列が使われる(関数は文言を持たない)。
const BUG_TEXTS = {
  subject: "件名X",
  whatHeading: "見出し1",
  whereHeading: "見出し2",
  infoDivider: "――――――――――",
  infoNotice: "案内1\n案内2",
  versionLabel: "版",
  userAgentLabel: "端末",
  accountIdLabel: "ID",
  unknown: "不明X",
  none: "なしX",
};
const REQUEST_TEXTS = {
  subject: "件名X",
  inconvenienceHeading: "見出し1",
  improvementHeading: "見出し2",
};

function bugBody(version: string, userAgent: string, accountId: string) {
  return [
    "見出し1",
    "",
    "",
    "見出し2",
    "",
    "",
    "――――――――――",
    "案内1",
    "案内2",
    "",
    `版: ${version}`,
    `端末: ${userAgent}`,
    `ID: ${accountId}`,
  ].join("\n");
}

describe("contactMailUrl", () => {
  describe("不具合", () => {
    it("版・userAgent・アカウントIDを渡すと、宛先が公式メールで、件名と本文が全文一致するURLを返す", () => {
      // Given
      const info = {
        version: "abc1234",
        userAgent: "UA-x",
        accountId: "user-1",
      };

      // When
      const url = contactMailUrl({
        kind: "bug",
        to: SUPPORT_EMAIL,
        texts: BUG_TEXTS,
        info,
      });

      // Then
      expect(url.startsWith(`mailto:${SUPPORT_EMAIL}?`)).toBe(true);
      expect(decodeMailto(url)).toEqual({
        to: SUPPORT_EMAIL,
        subject: "件名X",
        body: bugBody("abc1234", "UA-x", "user-1"),
      });
    });

    it.each([
      ["null", null],
      ["空文字", ""],
    ])(
      "版・userAgent・アカウントIDが%sのとき、版とuserAgentは「不明」、アカウントIDは「なし」になる",
      (_name, empty) => {
        // Given
        const info = { version: empty, userAgent: empty, accountId: empty };

        // When
        const url = contactMailUrl({
          kind: "bug",
          to: SUPPORT_EMAIL,
          texts: BUG_TEXTS,
          info,
        });

        // Then
        expect(decodeMailto(url).body).toBe(bugBody("不明X", "不明X", "なしX"));
      },
    );
  });

  describe("要望", () => {
    it("本文は、渡した見出しだけで構成され、案内と自動で入る情報を含まない", () => {
      // Given
      // When
      const url = contactMailUrl({
        kind: "request",
        to: SUPPORT_EMAIL,
        texts: REQUEST_TEXTS,
      });

      // Then
      expect(decodeMailto(url).body).toBe(
        ["見出し1", "", "", "見出し2", "", ""].join("\n"),
      );
    });
  });

  describe("符号化", () => {
    it("件名と本文が記号・日本語・改行を含むとき、復号すると元の文字列に一致し、改行は%0D%0Aで表される", () => {
      // Given
      const subject = "A&B?C#D%E+F G 日本語";
      const heading = "行1\n行2&?#%+ 日本語";

      // When
      const url = contactMailUrl({
        kind: "request",
        to: SUPPORT_EMAIL,
        texts: {
          subject,
          inconvenienceHeading: heading,
          improvementHeading: "h2",
        },
      });

      // Then
      const decoded = decodeMailto(url);
      expect(decoded.subject).toBe(subject);
      expect(decoded.body).toBe(`${heading}\n\n\nh2\n\n`);
      expect(url).toBe(
        `mailto:${SUPPORT_EMAIL}?subject=A%26B%3FC%23D%25E%2BF%20G%20%E6%97%A5%E6%9C%AC%E8%AA%9E&body=%E8%A1%8C1%0D%0A%E8%A1%8C2%26%3F%23%25%2B%20%E6%97%A5%E6%9C%AC%E8%AA%9E%0D%0A%0D%0A%0D%0Ah2%0D%0A%0D%0A`,
      );
    });
  });
});
