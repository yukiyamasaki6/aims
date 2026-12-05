"use client";

import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import type { NoticeSource } from "../application/notice-source";
import type { Notice } from "../domain/notice";

// 画面が見えている間に、告知を読み直す間隔。
const RELOAD_INTERVAL_MS = 5 * 60 * 1000;

// 告知を、起動、画面が見える状態、通信の復帰、画面が見えている間の一定の間隔で読み直す。
function useNotice(source: NoticeSource): Notice | null {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    let stopped = false;
    // 読み込みが重なったとき、後に始めた読み込みの結果だけを使う。
    let latest = 0;
    const reload = () => {
      latest += 1;
      const mine = latest;
      void source.read().then((next) => {
        if (!stopped && mine === latest) setNotice(next);
      });
    };
    const reloadIfVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    // オフラインでは告知を出さない。先に始めた読み込みの結果も使わない。
    const hide = () => {
      latest += 1;
      setNotice(null);
    };
    reload();
    document.addEventListener("visibilitychange", reloadIfVisible);
    window.addEventListener("online", reload);
    window.addEventListener("offline", hide);
    const timer = window.setInterval(reloadIfVisible, RELOAD_INTERVAL_MS);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", reloadIfVisible);
      window.removeEventListener("online", reload);
      window.removeEventListener("offline", hide);
      window.clearInterval(timer);
    };
  }, [source]);
  return notice;
}

function NoticeSection({ notice }: { notice: Notice }) {
  const t = useTranslations("notice");
  const format = useFormatter();
  const publishedAt = format.dateTime(new Date(notice.publishedAt), {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <section
      aria-label={t("bannerLabel")}
      className="max-h-2/5 shrink-0 overflow-y-auto border-b bg-muted px-4 py-2 text-sm"
    >
      <p className="text-muted-foreground">
        {t("bannerHeading", { publishedAt })}
      </p>
      <p className="whitespace-pre-wrap break-words">{notice.body}</p>
    </section>
  );
}

// 告知があれば画面の上部に出し、残りの高さに画面を描く。
// 告知の有無が変わっても画面を作り直さないよう、告知が無いときも同じ入れ子で描く。
export function NoticeBanner({
  source,
  children,
}: {
  source: NoticeSource;
  children: ReactNode;
}) {
  const notice = useNotice(source);
  return (
    <div className="flex h-full flex-col">
      {notice && <NoticeSection notice={notice} />}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
