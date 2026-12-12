import { expect, type Page } from "@playwright/test";
import type { LegalKind } from "@/legal";
import {
  currentLegalVersionOnDiskOf,
  effectiveDateLineOf,
} from "@/legal/legal-test-helpers";
import { PRIVACY_PATH, TERMS_PATH } from "@/routes";

export const LEGAL_KINDS: LegalKind[] = ["terms", "privacy"];

export const LEGAL_PATHS: Record<LegalKind, string> = {
  terms: TERMS_PATH,
  privacy: PRIVACY_PATH,
};

// 版の本文が表示されていることを、本文の施行日の行で確かめる。
export async function expectLegalVersionShown(page: Page, version: string) {
  await expect(page.getByText(effectiveDateLineOf(version))).toBeVisible();
}

// 文書の現行版の画面へ移り、実際の文書のファイルと今日の日付から求めた現行版が表示されていることを確かめる。
export async function expectCurrentLegalDocument(page: Page, kind: LegalKind) {
  const version = await currentLegalVersionOnDiskOf(kind, new Date());
  expect(version).not.toBeNull();
  await expect(page).toHaveURL(new RegExp(`${LEGAL_PATHS[kind]}$`));
  await expectLegalVersionShown(page, version as string);
}
