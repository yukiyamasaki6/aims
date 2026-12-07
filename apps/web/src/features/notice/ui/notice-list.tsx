import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { type Notice, newestFirst } from "../domain/notice";
import { NoticeText, noticeToneOf } from "./notice-text";

// 今出ている全てのお知らせを、発行日時の新しい順に並べる。閉じた状態に依存しない。
export function NoticeList({ notices }: { notices: readonly Notice[] }) {
  const t = useTranslations("notice");
  if (notices.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{t("empty")}</p>;
  }
  return (
    <ul className="flex h-full flex-col gap-3 overflow-y-auto p-4 text-sm">
      {newestFirst(notices).map((notice) => (
        <li
          key={notice.publishedAt}
          className={cn(
            "rounded-lg border p-3",
            noticeToneOf(notice.importance),
          )}
        >
          <NoticeText notice={notice} />
        </li>
      ))}
    </ul>
  );
}
