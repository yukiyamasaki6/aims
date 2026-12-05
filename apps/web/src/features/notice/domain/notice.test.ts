import { describe, expect, it } from "vitest";
import { noticeOf } from "./notice";

const notice = (fields: Record<string, unknown>) => ({ notice: fields });
const valid = {
  body: "サービスを再開しました。",
  publishedAt: "2026-12-01T09:00:00+09:00",
};

describe("noticeOf", () => {
  it("本文と出した日時のある文書は、本文と、日時をエポックからのミリ秒にした告知にする", () => {
    // Given
    // When
    const result = noticeOf(notice(valid));

    // Then
    expect(result).toEqual({
      body: "サービスを再開しました。",
      publishedAt: Date.UTC(2026, 11, 1, 0, 0),
    });
  });

  it.each([
    { shape: "告知がnull", content: { notice: null } },
    { shape: "告知の欄が無い", content: {} },
    { shape: "文書がnull", content: null },
    { shape: "文書が文字列", content: "サービスを停止しています。" },
    { shape: "告知が文字列", content: { notice: "停止" } },
    {
      shape: "本文が無い",
      content: notice({ publishedAt: valid.publishedAt }),
    },
    { shape: "本文が空白だけ", content: notice({ ...valid, body: " \n" }) },
    { shape: "本文が数値", content: notice({ ...valid, body: 1 }) },
    { shape: "日時が無い", content: notice({ body: valid.body }) },
    { shape: "日時が数値", content: notice({ ...valid, publishedAt: 0 }) },
    {
      shape: "日時が解釈できない文字列",
      content: notice({ ...valid, publishedAt: "きのう" }),
    },
  ])("$shapeときは、告知なしにする", ({ content }) => {
    // Given
    // When
    const result = noticeOf(content);

    // Then
    expect(result).toBeNull();
  });
});
