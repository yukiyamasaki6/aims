import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { createTranslator } from "next-intl";
import { intlConfig } from "@/i18n";
import {
  japanDateOf,
  type LegalKind,
  LegalScreen,
  legalPageViewOf,
  legalVersionsOf,
} from "@/legal";

// 利用規約とプライバシーポリシーの画面(現行版と各版)のページが共通に使う部品。本文のファイルを読み、版の規則と画面へ渡す。

const t = createTranslator({ ...intlConfig, namespace: "legal" });

// 画面の題名(文書の名称)と説明。
export function legalMetadataOf(kind: LegalKind): Metadata {
  return { title: t(kind), description: t(`${kind}Description`) };
}

// 本文の置き場(`src/content/legal/<種類>/<版>.md`)。ビルドはこのパスの式から本文を追跡して成果物に含める(`.next/server/app/(public)/terms/page.js.nft.json`など)ため、式を変えたら含まれることを確かめる。
function directoryOf(kind: LegalKind): string {
  return path.join(process.cwd(), "src", "content", "legal", kind);
}

// 文書の画面。`requested`は版のURLの版で、現行版の画面ではnull。
// 現行版と版の区別は施行日の0時(日本時間)に切り替わるため、要求ごとに描く。
// 画面に出す版が無い(施行日が到来した版が無い、または存在しない版)ときは404。本文を読むのは一覧にある版だけなので、URLの値でほかのファイルを読まない。
export async function LegalPage({
  kind,
  requested,
}: {
  kind: LegalKind;
  requested: string | null;
}) {
  await connection();
  const directory = directoryOf(kind);
  const view = legalPageViewOf(
    legalVersionsOf(await readdir(directory)),
    japanDateOf(new Date()),
    requested,
  );
  if (view === null) notFound();
  const markdown = await readFile(
    path.join(directory, `${view.version}.md`),
    "utf8",
  );
  return <LegalScreen kind={kind} view={view} markdown={markdown} />;
}
