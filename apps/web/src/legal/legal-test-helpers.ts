import { readdir } from "node:fs/promises";
import path from "node:path";
import {
  japanDateOf,
  type LegalKind,
  legalPageViewOf,
  legalVersionsOf,
} from "./legal-version";

// 実際の文書のファイルの置き場(src/content/legal/<種類>/)。テストとE2Eは、apps/webを作業ディレクトリにして動く。
export function legalContentDirOf(kind: LegalKind): string {
  return path.join(process.cwd(), "src", "content", "legal", kind);
}

// 実際の文書のファイルの名前。
export function legalFileNamesOf(kind: LegalKind): Promise<string[]> {
  return readdir(legalContentDirOf(kind));
}

// 実際の文書のファイルにある版(新しい順)。
export async function legalVersionsOnDiskOf(kind: LegalKind) {
  return legalVersionsOf(await legalFileNamesOf(kind));
}

// 実際の文書のファイルと、ある時点の日本時間の日付から求めた現行版。無ければnull。
export async function currentLegalVersionOnDiskOf(kind: LegalKind, now: Date) {
  return (
    legalPageViewOf(await legalVersionsOnDiskOf(kind), japanDateOf(now), null)
      ?.version ?? null
  );
}

// 版の本文の冒頭にある施行日の行。表示された版を見分けるのに使う(本文は文言の一覧でなく文書のファイルにあるため、書式を直接書く)。
export function effectiveDateLineOf(version: string): string {
  const [year, month, day] = version.split("-").map(Number);
  return `施行日：${year}年${month}月${day}日`;
}
