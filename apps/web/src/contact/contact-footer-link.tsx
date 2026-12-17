"use client";

import { useTranslations } from "next-intl";
import { buttonVariants, cn } from "@/ui";
import { CONTACT_EMAIL } from "./contact-mail";

// フッターのリンクと同じ見た目(`legal`のフッターにも同じ値がある)。
const FOOTER_STYLE = cn(
  buttonVariants({ variant: "ghost" }),
  "font-normal text-muted-foreground",
);

// フッターの「お問い合わせ」。宛先だけを公式メールとする`mailto:`のリンク(件名と本文なし)。アドレスの文字は画面に出さない。
export function ContactFooterLink() {
  const t = useTranslations("contact");
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} className={FOOTER_STYLE}>
      {t("footerLink")}
    </a>
  );
}
