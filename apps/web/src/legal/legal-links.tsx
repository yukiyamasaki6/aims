"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { PRIVACY_PATH, TERMS_PATH } from "@/routes";
import { ActionRowList, buttonVariants, cn } from "@/ui";

// 両文書の現行版へのリンク。フッターのリンクは同じタブで、設定のリンクは設定パネルを残すために別のタブで開く(別のタブで開くので、アプリ内の移動と先読みを持つ`Link`は使わない)。

// フッターのリンク。アプリの小さな操作(ゴーストのボタン)と同じ押せる範囲と反応で、文字は補足の色にする。
const FOOTER_LINK_STYLE = cn(
  buttonVariants({ variant: "ghost" }),
  "font-normal text-muted-foreground",
);

const ROW_LINK_STYLE = cn(buttonVariants({ variant: "ghost", size: "row" }));

// 未ログインでも開く画面(紹介、利用規約、プライバシーポリシー)の共通のフッター。両文書へのリンクに続けて、渡された子を同じ1行に並べる(子の中身は知らない)。
export function LegalFooter({ children }: { children?: ReactNode }) {
  const t = useTranslations("legal");
  return (
    <footer className="shrink-0 bg-muted">
      <div className="mx-auto flex max-w-xl flex-wrap justify-center gap-x-2 px-8 py-2">
        <Link href={TERMS_PATH} className={FOOTER_LINK_STYLE}>
          {t("terms")}
        </Link>
        <Link href={PRIVACY_PATH} className={FOOTER_LINK_STYLE}>
          {t("privacy")}
        </Link>
        {children}
      </div>
    </footer>
  );
}

// 設定の分類「規約」の本文。行全体が押せるリンクの2行を、分類「アカウント」と同じく行の間だけを線で区切って並べる。本文に分類の見出しは置かない。
export function LegalSettingsLinks() {
  const t = useTranslations("legal");
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-xl px-8 pt-4 pb-8">
        <ActionRowList>
          <a
            href={TERMS_PATH}
            target="_blank"
            rel="noopener noreferrer"
            className={ROW_LINK_STYLE}
          >
            {t("terms")}
          </a>
          <a
            href={PRIVACY_PATH}
            target="_blank"
            rel="noopener noreferrer"
            className={ROW_LINK_STYLE}
          >
            {t("privacy")}
          </a>
        </ActionRowList>
      </div>
    </div>
  );
}
