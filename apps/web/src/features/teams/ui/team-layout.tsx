import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { BACK_CONTROL_CLASS, BackIcon } from "@/components/back-control";
import { TEAMS_PATH } from "@/routes";

// 一覧の画面へ戻るリンク。チームの画面と追加の画面のヘッダーに置く。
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

// サインインと同じ列(最大幅、余白、上下中央)の本文。初回のユーザー名の設定と追加の画面が使う。
export function TeamCenteredBody({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center gap-6 p-8">
        {children}
      </main>
    </div>
  );
}
