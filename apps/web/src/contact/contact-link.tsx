"use client";

import { useTranslations } from "next-intl";
import { buttonVariants } from "@/ui";
import type { ContactEnvironment } from "./browser-contact";
import {
  CONTACT_EMAIL,
  type ContactKind,
  contactMailUrl,
} from "./contact-mail";

// 連絡先の操作。押すと、その種別のメール作成画面を開く。状態を持たない。
// 不具合のときは、押した時点で取っ手から自動入力の値を読む(要望は読まない)。
// kind: 種別。contact: ブラウザの取っ手。設定パネルの行として描く。
export function ContactLink({
  kind,
  contact,
}: {
  kind: ContactKind;
  contact: ContactEnvironment;
}) {
  const t = useTranslations("contact");

  const open = () => {
    contact.openMail(
      kind === "bug"
        ? contactMailUrl({
            kind,
            to: CONTACT_EMAIL,
            texts: {
              subject: t("bugSubject"),
              whatHeading: t("bugWhatHeading"),
              whereHeading: t("bugWhereHeading"),
              infoDivider: t("bugInfoDivider"),
              infoNotice: t("bugInfoNotice"),
              versionLabel: t("versionLabel"),
              userAgentLabel: t("userAgentLabel"),
              accountIdLabel: t("accountIdLabel"),
              unknown: t("unknown"),
              none: t("none"),
            },
            info: {
              version: contact.readAppVersion(),
              userAgent: contact.readUserAgent(),
              accountId: contact.readAccountId(),
            },
          })
        : contactMailUrl({
            kind,
            to: CONTACT_EMAIL,
            texts: {
              subject: t("requestSubject"),
              inconvenienceHeading: t("requestInconvenienceHeading"),
              improvementHeading: t("requestImprovementHeading"),
            },
          }),
    );
  };

  return (
    <button
      type="button"
      onClick={open}
      className={buttonVariants({ variant: "ghost", size: "row" })}
    >
      {t(kind === "bug" ? "bugAction" : "requestAction")}
    </button>
  );
}
