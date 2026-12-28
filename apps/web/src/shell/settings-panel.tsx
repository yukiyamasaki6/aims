"use client";

import { Bell, FileText, Mail, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_CONTACT_HASH,
  SETTINGS_LEGAL_HASH,
  SETTINGS_NOTICES_HASH,
} from "@/routes";
import { CategoryDialog } from "./category-dialog";
import { isSettingsItemView, type SettingsView } from "./settings-location";

// 設定パネル。分類つきのダイアログに、全体の設定の分類を渡す。
// view: 開いている表示(閉じているときはnull)。onMove: パネルの中で移る。onClose: 閉じる。
// children: 表示の中身(入口が組み立てる)。
export function SettingsPanel({
  view,
  onMove,
  onClose,
  children,
}: {
  view: SettingsView | null;
  onMove: (view: SettingsView) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("settings");
  return (
    <CategoryDialog
      open={view !== null}
      title={t("title")}
      closeLabel={t("close")}
      onClose={onClose}
      categories={[
        {
          key: "account",
          href: SETTINGS_ACCOUNT_HASH,
          icon: UserRound,
          label: t("accountTitle"),
          current:
            view === "account" || (view !== null && isSettingsItemView(view)),
          onSelect: () => onMove("account"),
        },
        {
          key: "notices",
          href: SETTINGS_NOTICES_HASH,
          icon: Bell,
          label: t("noticesTitle"),
          current: view === "notices",
          onSelect: () => onMove("notices"),
        },
        {
          key: "legal",
          href: SETTINGS_LEGAL_HASH,
          icon: FileText,
          label: t("legalTitle"),
          current: view === "legal",
          onSelect: () => onMove("legal"),
        },
        {
          key: "contact",
          href: SETTINGS_CONTACT_HASH,
          icon: Mail,
          label: t("contactTitle"),
          current: view === "contact",
          onSelect: () => onMove("contact"),
        },
      ]}
    >
      {children}
    </CategoryDialog>
  );
}
