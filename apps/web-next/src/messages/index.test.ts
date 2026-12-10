import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { messages } from "./index";

type MessageTree = { readonly [key: string]: string | MessageTree };

function leafPaths(tree: MessageTree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${prefix}${key}`, value] as [string, string]]
      : leafPaths(value, `${prefix}${key}.`),
  );
}

describe("文言の一覧", () => {
  it("一覧の全ての本文が、書式として整形でき、空にならない", () => {
    // Given
    const t = createTranslator({
      locale: "ja",
      messages,
      onError: (error) => {
        throw error;
      },
    }) as unknown as (key: string, values: Record<string, string>) => string;
    const leaves = leafPaths(messages);

    // When
    const texts = leaves.map(([key, body]) => {
      const names = [...body.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
      const values = Object.fromEntries(names.map((name) => [name, "値"]));
      return [key, t(key, values)] as const;
    });

    // Then
    expect(leaves.length).toBeGreaterThan(0);
    expect(texts.filter(([, text]) => text === "")).toEqual([]);
  });

  it("テストの補助は、名前空間ごとに同じ一覧の文を返す", () => {
    expect(translatorFor("shared")("appName")).toBe("AIMS");
  });
});
