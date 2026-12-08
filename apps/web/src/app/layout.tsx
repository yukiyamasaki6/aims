import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { createTranslator } from "next-intl";
import { intlConfig } from "@/i18n/messages";
import "./globals.css";
import { RootClientEntry } from "./root-client-entry";

// 静的なまま、文言の設定から解決する。
const t = createTranslator({ ...intlConfig, namespace: "shared" });

export const metadata: Metadata = {
  title: t("appName"),
  description: t("appDescription"),
};

// interactiveWidget: "resizes-visual" により、モバイルのソフトキーボード展開時に
// レイアウトビューポートを縮めない。--app-height（既定は100dvh）が変わらず、
// ヘッダ等の配置が動かない。position: fixedのDialog等はキーボードに隠れうるが、
// フォーカスした入力欄はブラウザがvisual viewportを動かして見せる
// （対応ブラウザのみ。Android Chromeは対応、iOS Safariは非対応のため実機確認が必要）。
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
      {/* アプリ全体が描かれる領域の高さは、根の枠であるこのbodyだけが
          --app-heightで決め、画面はその高さに従う。既定は100dvh（動的
          ビューポート高さ。h-screenの100vhはアドレスバー等の出し入れに追従
          せず、下部要素が隠れることがある）で、スタンドアロンでは
          useAppHeightがinnerHeightに差し替える。 */}
      <body className="h-(--app-height) overflow-hidden">
        <RootClientEntry>{children}</RootClientEntry>
      </body>
    </html>
  );
}
