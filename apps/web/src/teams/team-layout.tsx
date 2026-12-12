import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { TEAMS_PATH } from "@/routes";
import { AppLink, BACK_CONTROL_CLASS, BackIcon } from "@/shell";

// 一覧の画面へ戻るリンク。チームの画面と参加の画面のヘッダーに置く。
export function BackToTeams() {
  const t = useTranslations("teams");
  return (
    <AppLink href={TEAMS_PATH} className={BACK_CONTROL_CLASS}>
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </AppLink>
  );
}

// 本文。スクロールの入れ物と、幅を絞った列。
export function TeamBody({
  className = "pb-8",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="h-full overflow-y-auto">
      <main
        className={`mx-auto flex min-h-full w-full max-w-xl flex-col gap-6 px-8 pt-4 ${className}`}
      >
        {children}
      </main>
    </div>
  );
}
