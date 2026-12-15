import { describe, expect, it } from "vitest";
import type { LegalKind } from ".";
import { legalFileNamesOf } from "./legal-test-helpers";

// `YYYY-MM-DD.md`で、日付が実在する(2月30日などは翌月へ繰り越されるため、書き戻すと一致しない)。
function isVersionFileName(name: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})\.md$/.exec(name);
  if (match === null) return false;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.toISOString().slice(0, 10) === `${year}-${month}-${day}`;
}

// 実際の文書のファイルを読む。版の名前の誤りを止める(本文の施行日がファイル名の版と一致することは、ページのテストが全ての版を描いて確かめる)。
describe("文書のファイル", () => {
  it.each<LegalKind>(["terms", "privacy"])(
    "%sは、版が1つ以上あり、全てのファイルの名前が実在する日付の版の形である",
    async (kind) => {
      // Given
      // When
      const files = await legalFileNamesOf(kind);

      // Then
      expect(files.length).toBeGreaterThan(0);
      expect(files.filter((name) => !isVersionFileName(name))).toEqual([]);
    },
  );
});
