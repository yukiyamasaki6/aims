import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { LegalKind } from ".";
import {
  effectiveDateLineOf,
  legalContentDirOf,
  legalFileNamesOf,
  legalVersionsOnDiskOf,
} from "./legal-test-helpers";

// 実際の文書のファイルを読む。版の名前の誤りと、公開前に施行日を決めるときの置き換え漏れ(ファイル名と本文の片方だけ)を止める。
describe("文書のファイル", () => {
  it.each<LegalKind>(["terms", "privacy"])(
    "%sは、版が1つ以上あり、全てのファイルの名前が版の形で、本文の施行日がファイル名の版と一致する",
    async (kind) => {
      // Given
      const files = await legalFileNamesOf(kind);

      // When
      const versions = await legalVersionsOnDiskOf(kind);
      const mismatched: string[] = [];
      for (const version of versions) {
        const body = await readFile(
          path.join(legalContentDirOf(kind), `${version}.md`),
          "utf8",
        );
        if (!body.includes(effectiveDateLineOf(version)))
          mismatched.push(version);
      }

      // Then
      expect(versions.length).toBeGreaterThan(0);
      expect(versions.map((version) => `${version}.md`).sort()).toEqual(
        [...files].sort(),
      );
      expect(mismatched).toEqual([]);
    },
  );
});
