import { describe, expect, it } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { roundsMessages } from "./rounds-messages";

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

// 文言の本文の木から、全ての値を集める。
function valuesOf(node: unknown): string[] {
  if (typeof node === "string") return [node];
  return Object.values(node as object).flatMap(valuesOf);
}

describe("ラウンドの画面の文言", () => {
  it("どの文言も「所有者」という語を使わない", () => {
    // Given

    // When
    const values = valuesOf(roundsMessages);

    // Then
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter((value) => value.includes("所有者"))).toEqual([]);
  });
});
