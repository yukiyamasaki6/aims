import type { Metadata } from "next";
import { createTranslator } from "next-intl";
import { intlConfig } from "@/i18n";
import { HOME_PATH, PRIVACY_PATH, TERMS_PATH } from "@/routes";

// 約束の正本：検索と共有に向けた情報(代表URLの基点、掲載する経路、構造化データ)。

const t = createTranslator({ ...intlConfig, namespace: "shared" });

// 代表URLと、サイトマップ・構造化データの絶対URLの基点。プレビューの配信でも本番を指すため、環境で変えない。
export const SITE_URL = new URL("https://aims-archery.com");

// 検索に掲載する経路の一覧。ほかの経路は掲載しない。
export const INDEXED_PATHS = [HOME_PATH, TERMS_PATH, PRIVACY_PATH] as const;

// 掲載するページのメタデータ(自身を指す代表URLと、掲載可の指示)。
export function indexedPageMetadataOf(
  path: (typeof INDEXED_PATHS)[number],
): Metadata {
  return {
    alternates: { canonical: path },
    robots: { index: true, follow: true },
  };
}

// サイトの名称とURLを検索エンジンに伝える構造化データ(schema.orgのWebSite)。
export const WEBSITE_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: t("appName"),
  alternateName: t("appFullName"),
  url: SITE_URL.href,
  description: t("appDescription"),
  inLanguage: "ja",
};
