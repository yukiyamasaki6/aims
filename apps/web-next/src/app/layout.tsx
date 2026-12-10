import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { createTranslator } from "next-intl";
import { intlConfig } from "@/i18n";
import "./globals.css";
import { RootClientEntry } from "./root-client-entry";

// 静的なまま、文言の設定から解決する。
const t = createTranslator({ ...intlConfig, namespace: "shared" });

export const metadata: Metadata = {
  title: t("appName"),
  description: t("appDescription"),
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
    <html lang="ja" className={GeistSans.variable}>
      {/* アプリ全体が描かれる領域の高さは、根の枠であるこのbodyだけが--app-heightで決め、画面はその高さに従う。 */}
      <body className="h-(--app-height) overflow-hidden">
        <RootClientEntry>{children}</RootClientEntry>
      </body>
    </html>
  );
}
