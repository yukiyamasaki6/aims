"use client";

import Link from "next/link";
import { HOME_PATH } from "@/routes";
import { LogoImage } from "@/ui";

// 紹介画面へ移るロゴ。レフトパネルと、公開の画面(紹介、文書)とサインイン画面のヘッダーが使う。
// 文言をクライアントの提供元から読むため、サーバーの枠(公開の画面のレイアウト)から置けるようクライアントの部品にする。
export function LogoLink() {
  return (
    <Link href={HOME_PATH} className="shrink-0">
      <LogoImage />
    </Link>
  );
}
