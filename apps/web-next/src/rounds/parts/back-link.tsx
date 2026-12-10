"use client";

import { useTranslations } from "next-intl";
import { AppLink, BACK_CONTROL_CLASS, BackIcon } from "@/shell";
import { originPathOf, type RoundOrigin } from "./origin";

// 遷移元(ホームか履歴)へ戻るリンク。左矢印だけを表示し、読み上げの名前は「戻る」にする。
export function BackLink({ origin }: { origin: RoundOrigin }) {
  const t = useTranslations("rounds");
  return (
    <AppLink href={originPathOf(origin)} className={BACK_CONTROL_CLASS}>
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </AppLink>
  );
}
