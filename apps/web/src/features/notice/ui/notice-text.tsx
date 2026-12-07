import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { Notice } from "../domain/notice";

// 重要度ごとの色。帯と設定の一覧で共有する。
export function noticeToneOf(importance: Notice["importance"]): string {
  return importance === "important"
    ? "bg-warning text-warning-foreground"
    : "bg-card text-foreground";
}

// 重要度のラベルと発行日時の見出し、本文(文字として表示する)。帯と設定の一覧で共有する。
export function NoticeText({
  notice,
  bodyClassName,
  scrollable,
}: {
  notice: Notice;
  bodyClassName?: string;
  scrollable?: boolean;
}) {
  const t = useTranslations("notice");
  const format = useFormatter();
  const important = notice.importance === "important";
  const publishedAt = format.dateTime(new Date(notice.publishedAt), {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <>
      <p className={important ? "font-medium" : "text-muted-foreground"}>
        {t(important ? "importantHeading" : "normalHeading", { publishedAt })}
      </p>
      <p
        // スクロールする本文は、キーボードで操作できるようフォーカスを受ける。
        tabIndex={scrollable ? 0 : undefined}
        className={cn(
          "leading-5 whitespace-pre-wrap break-words",
          bodyClassName,
        )}
      >
        {notice.body}
      </p>
    </>
  );
}
