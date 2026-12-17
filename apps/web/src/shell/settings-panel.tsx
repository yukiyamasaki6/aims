"use client";

import {
  Bell,
  FileText,
  type LucideIcon,
  Mail,
  UserRound,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { MouseEvent, ReactNode } from "react";
import {
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_CONTACT_HASH,
  SETTINGS_LEGAL_HASH,
  SETTINGS_NOTICES_HASH,
} from "@/routes";
import { cn, Dialog, DialogContent, DialogTitle } from "@/ui";
import { isSettingsItemView, type SettingsView } from "./settings-location";

// 設定パネル。今の画面の上に重ねるモーダルのダイアログで、見出し、閉じる、分類の一覧と、表示の領域を描く。
// view: 開いている表示(閉じているときはnull)。onMove: パネルの中で移る。onClose: 閉じる。
// children: 表示の中身(入口が組み立てる)。
// 閉じた後のフォーカスの戻し先は指定せず、ダイアログの部品の既定(開く前にフォーカスがあった要素)に任せる。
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
    <Dialog
      open={view !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 max-md:inset-0 max-md:h-full max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 md:h-[85vh] md:max-w-3xl">
        <div className="flex h-[45px] shrink-0 items-center gap-2 border-b px-1.5">
          <DialogTitle className="truncate p-1.5 font-normal leading-5">
            {t("title")}
          </DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="ml-auto flex shrink-0 items-center p-1.5"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          {/* 幅768px以上は左の縦の列。幅768px未満は上の横並びのタブで、折り返さず、はみ出すと並びだけが横にスクロールする。 */}
          <nav className="flex shrink-0 gap-0 p-2 max-md:overflow-x-auto max-md:border-b md:w-48 md:flex-col md:border-r">
            <CategoryLink
              href={SETTINGS_ACCOUNT_HASH}
              icon={UserRound}
              current={
                view === "account" ||
                (view !== null && isSettingsItemView(view))
              }
              onSelect={() => onMove("account")}
            >
              {t("accountTitle")}
            </CategoryLink>
            <CategoryLink
              href={SETTINGS_NOTICES_HASH}
              icon={Bell}
              current={view === "notices"}
              onSelect={() => onMove("notices")}
            >
              {t("noticesTitle")}
            </CategoryLink>
            <CategoryLink
              href={SETTINGS_LEGAL_HASH}
              icon={FileText}
              current={view === "legal"}
              onSelect={() => onMove("legal")}
            >
              {t("legalTitle")}
            </CategoryLink>
            <CategoryLink
              href={SETTINGS_CONTACT_HASH}
              icon={Mail}
              current={view === "contact"}
              onSelect={() => onMove("contact")}
            >
              {t("contactTitle")}
            </CategoryLink>
          </nav>
          <div className="min-h-0 min-w-0 flex-1">
            <div className="h-full">{children}</div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 分類の一覧の項目。選んでいる分類にaria-current="page"と現在の見た目を付ける。
function CategoryLink({
  href,
  icon: Icon,
  current,
  onSelect,
  children,
}: {
  href: string;
  icon: LucideIcon;
  current: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      aria-current={current ? "page" : undefined}
      onClick={(event: MouseEvent) => {
        event.preventDefault();
        onSelect();
      }}
      className={cn(
        // 横並びの各タブは分類の名称と内側の余白の幅で、伸ばさない(分類が1つでも横いっぱいに広がらない)。
        "flex h-11 shrink-0 items-center gap-0 whitespace-nowrap rounded-lg px-3 py-3 text-sm transition-colors md:gap-2",
        current ? "bg-foreground/10 font-medium" : "hover:bg-foreground/5",
      )}
    >
      <Icon className="hidden size-5 shrink-0 md:block" aria-hidden="true" />
      {children}
    </a>
  );
}
