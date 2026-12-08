"use client";

import { Bell, type LucideIcon, UserRound, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MouseEvent, ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { SETTINGS_ACCOUNT_HASH, SETTINGS_NOTICES_HASH } from "@/routes";
import type { SettingsView } from "../domain/settings-location";

// 設定パネル。今の画面の上に重ねるモーダルのダイアログで、見出し、閉じる、分類の一覧と、表示の領域を描く。
// view: 開いている表示(閉じているときはnull)。busy: 項目の処理中(閉じる操作と分類を押せない見た目にする)。onMove: パネルの中で移る。onClose: 閉じる。
// children: 表示の中身(入口が組み立てる)。表示が変わると外す(入力と途中の経過は残らない)。
// 閉じた後のフォーカスの戻し先は指定せず、ダイアログの部品の既定(開く前にフォーカスがあった要素)に任せる。
export function SettingsPanel({
  view,
  busy,
  onMove,
  onClose,
  children,
}: {
  view: SettingsView | null;
  busy: boolean;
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
            disabled={busy}
            aria-label={t("close")}
            className="ml-auto flex shrink-0 items-center p-1.5 disabled:opacity-50"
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
              current={view !== null && view !== "notices"}
              disabled={busy}
              onSelect={() => onMove("account")}
            >
              {t("accountTitle")}
            </CategoryLink>
            <CategoryLink
              href={SETTINGS_NOTICES_HASH}
              icon={Bell}
              current={view === "notices"}
              disabled={busy}
              onSelect={() => onMove("notices")}
            >
              {t("noticesTitle")}
            </CategoryLink>
          </nav>
          <div className="min-h-0 min-w-0 flex-1">
            {/* 表示ごとにkeyを変えて作り直す。 */}
            <div key={view} className="h-full">
              {children}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 分類の一覧の項目。選んでいる分類にaria-current="page"と現在の見た目を付ける。処理中は押せない見た目にする(押下を受け付けないのは経路の操作)。
function CategoryLink({
  href,
  icon: Icon,
  current,
  disabled,
  onSelect,
  children,
}: {
  href: string;
  icon: LucideIcon;
  current: boolean;
  disabled: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      aria-current={current ? "page" : undefined}
      aria-disabled={disabled || undefined}
      onClick={(event: MouseEvent) => {
        event.preventDefault();
        onSelect();
      }}
      className={cn(
        // 横並びの各タブは分類の名称と内側の余白の幅で、伸ばさない(分類が1つでも横いっぱいに広がらない)。
        "flex h-11 shrink-0 items-center gap-0 whitespace-nowrap rounded-lg px-3 py-3 text-sm transition-colors md:gap-2",
        current
          ? "bg-foreground/10 font-medium"
          : !disabled && "hover:bg-foreground/5",
        disabled && "opacity-50",
      )}
    >
      <Icon className="hidden size-5 shrink-0 md:block" aria-hidden="true" />
      {children}
    </a>
  );
}
