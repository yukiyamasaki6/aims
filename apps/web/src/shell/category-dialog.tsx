"use client";

import { type LucideIcon, X } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cn, Dialog, DialogContent, DialogTitle } from "@/ui";
import { ScreenMenuProvider } from "./screen-frame";

type Category = {
  key: string;
  href: string;
  icon: LucideIcon;
  label: string;
  current: boolean;
  onSelect: () => void;
};

// 分類つきのダイアログ。今の画面の上に重ねるモーダルのダイアログで、見出し、閉じる、分類の一覧と、表示の領域を描く。幅768px未満では全画面にする。
// onClose: 閉じる操作。children: 表示の中身。中身の画面のヘッダーには、ダイアログを描く場所のメニューを出さない。
// 閉じた後のフォーカスの戻し先は指定せず、ダイアログの部品の既定(開く前にフォーカスがあった要素)に任せる。
export function CategoryDialog({
  open,
  title,
  closeLabel,
  onClose,
  categories,
  children,
}: {
  open: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  categories: Category[];
  children: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 max-md:inset-0 max-md:h-full max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 md:h-[85vh] md:max-w-3xl">
        <div className="flex h-[45px] shrink-0 items-center gap-2 border-b px-1.5">
          <DialogTitle className="truncate p-1.5 font-normal leading-5">
            {title}
          </DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="ml-auto flex shrink-0 items-center p-1.5"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          {/* 幅768px以上は左の縦の列。幅768px未満は上の横並びのタブで、折り返さず、はみ出すと並びだけが横にスクロールする。 */}
          <nav className="flex shrink-0 gap-0 p-2 max-md:overflow-x-auto max-md:border-b md:w-48 md:flex-col md:border-r">
            {categories.map(({ key, ...category }) => (
              <CategoryLink key={key} {...category} />
            ))}
          </nav>
          <div className="min-h-0 min-w-0 flex-1">
            <div className="h-full">
              <ScreenMenuProvider menu={null}>{children}</ScreenMenuProvider>
            </div>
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
  label,
  current,
  onSelect,
}: Omit<Category, "key">) {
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
      {label}
    </a>
  );
}
