"use client";

import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { HOME_PATH } from "@/routes";
import { useBeginMove } from "./app-link";

// 紹介画面へ移るロゴ。レフトパネルと、公開の画面(紹介、文書)とサインイン画面のヘッダーが使う。
// 文言をクライアントの提供元から読むため、サーバーの枠(公開の画面のレイアウト)から置けるようクライアントの部品にする。
// 紹介画面へはNext.jsが移るので、待っているアプリ内の移動は、ここでやめる。
// 幅は`public/logo.svg`のviewBoxの比で、高さ24pxのときの値。ロゴを作り直して比が変わったら合わせる。
export function LogoLink() {
  const t = useTranslations("shared");
  const begin = useBeginMove();
  return (
    <Link href={HOME_PATH} onNavigate={begin} className="shrink-0">
      <Image
        src="/logo.svg"
        alt={t("logoAlt")}
        width={87}
        height={24}
        className="block h-6 w-auto"
      />
    </Link>
  );
}
