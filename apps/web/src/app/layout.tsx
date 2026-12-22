import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { createTranslator } from "next-intl";
import { intlConfig } from "@/i18n";
import { INSTALL_PROMPT_SCRIPT } from "@/introduction";
import { SIGNED_IN_MARK_SCRIPT } from "@/session";
import { AUDIENCE_GATE_STYLE } from "./audience-gate";
import "./globals.css";
import { RootClientEntry } from "./root-client-entry";
import { SITE_URL } from "./site";

// 静的なまま、文言の設定から解決する。
const t = createTranslator({ ...intlConfig, namespace: "shared" });

// どのページも既定では掲載しない。掲載するページだけがindexedPageMetadataOfで掲載可にする。
// 共有の情報(openGraph、twitter)はここだけに書く。ページが書くと、まるごと置き換わり、opengraph-image.pngの画像も消える。
export const metadata: Metadata = {
  metadataBase: SITE_URL,
  title: { default: t("appName"), template: `%s | ${t("appName")}` },
  description: t("appDescription"),
  robots: { index: false },
  openGraph: { type: "website", siteName: t("appName"), locale: "ja_JP" },
  twitter: { card: "summary_large_image" },
};

// interactiveWidget: "resizes-visual" により、モバイルのソフトキーボード展開時にレイアウトビューポートを縮めない。
export const viewport: Viewport = {
  interactiveWidget: "resizes-visual",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // <html>の属性(サインインしていた利用者がいる印)は、描く前の判定のスクリプトが水和の前に付ける。
    <html lang="ja" className={GeistSans.variable} suppressHydrationWarning>
      <head>
        {/* 描く前の判定。印を付けるスクリプトは、本文より前で、最初の描画の前に動く。 */}
        <script>{SIGNED_IN_MARK_SCRIPT}</script>
        {/* アプリとして入れる確認のイベントを、どの画面でも水和の前から受け取り、ブラウザの自動の案内を止めて保管する。 */}
        <script>{INSTALL_PROMPT_SCRIPT}</script>
        <style>{AUDIENCE_GATE_STYLE}</style>
      </head>
      {/* アプリ全体が描かれる領域の高さは、根の枠であるこのbodyだけが--app-heightで決め、画面はその高さに従う。 */}
      <body className="h-(--app-height) overflow-hidden">
        <RootClientEntry>{children}</RootClientEntry>
      </body>
    </html>
  );
}
