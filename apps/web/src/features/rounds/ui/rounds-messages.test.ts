import { describe, expect, it } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";

const t = translatorFor("rounds");

describe("失敗の文言", () => {
  // 文言そのものを確かめる。画面のテストは翻訳の関数で文言を得るため、一覧の本文が変わっても通る。
  it.each([
    ["fetchFailure.failed", "読み込みに失敗しました。"],
    ["presetSaveFailure.saveFailed", "保存に失敗しました。"],
    ["presetDeleteFailure.deleteFailed", "削除に失敗しました。"],
  ] as const)("%sの文言は「%s」である", (key, expected) => {
    // Given

    // When
    const text = t(key);

    // Then
    expect(text).toBe(expected);
  });
});
