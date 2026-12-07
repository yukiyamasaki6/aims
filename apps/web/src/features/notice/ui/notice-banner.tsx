"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ClosedNoticeStore } from "../application/closed-notice-store";
import {
  closedKeysOf,
  type Notice,
  pickVisible,
  type StoredClosed,
} from "../domain/notice";
import { NoticeText, noticeToneOf } from "./notice-text";

// 左の列に見出しと本文、右の列の下端に閉じる(高さ44px)を置く。本文だけが最大4.5行の高さでスクロールし(5行目が半分見える)、スクロールバーは出さない。
// 読み上げは、重要度・日時・本文を囲む要素だけを対象にし、閉じるは外に置く。
function NoticeSection({
  notice,
  onClose,
}: {
  notice: Notice;
  onClose: () => void;
}) {
  const t = useTranslations("notice");
  const important = notice.importance === "important";
  return (
    <section
      aria-label={t("bannerLabel")}
      className={cn(
        "flex shrink-0 items-end gap-2 border-b px-4 py-2 text-sm",
        noticeToneOf(notice.importance),
      )}
    >
      <div
        key={notice.publishedAt}
        role={important ? "alert" : "status"}
        className="min-w-0 flex-1"
      >
        <NoticeText
          notice={notice}
          scrollable
          bodyClassName="max-h-[5.625rem] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        />
      </div>
      <Button
        variant="outline"
        className="h-11 shrink-0 px-4"
        aria-label={t(important ? "closeImportant" : "closeNormal")}
        onClick={onClose}
      >
        {t("closeLabel")}
      </Button>
    </section>
  );
}

// 閉じていない先頭のお知らせを画面の上部に出し、残りの高さに画面を描く。
// 保存した閉じた状態は、開いた後に読む(サーバーでの描画では読めないため、最初の描画では出さない)。
// お知らせの有無が変わっても画面を作り直さないよう、お知らせが無いときも同じ入れ子で描く。
export function NoticeBanner({
  notices,
  closedStore,
  children,
}: {
  notices: readonly Notice[];
  closedStore: ClosedNoticeStore;
  children: ReactNode;
}) {
  const [stored, setStored] = useState<StoredClosed | null>(null);
  useEffect(() => setStored(closedStore.read()), [closedStore]);
  const shown =
    stored === null
      ? undefined
      : pickVisible(notices, closedKeysOf(notices, stored));
  const close = (notice: Notice) => {
    closedStore.add(notice.persistence, notice.publishedAt);
    setStored((current) =>
      current === null
        ? current
        : {
            ...current,
            [notice.persistence]: new Set(current[notice.persistence]).add(
              notice.publishedAt,
            ),
          },
    );
  };
  return (
    <div className="flex h-full flex-col">
      {shown && <NoticeSection notice={shown} onClose={() => close(shown)} />}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
