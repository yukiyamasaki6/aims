import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TEAMS_PATH } from "@/routes";
import type { TeamFailure } from "../domain/team";

// 一覧の画面へ戻るリンク。チームの画面と追加の画面のヘッダーに置く。
export function BackToTeams() {
  const t = useTranslations("teams");
  return (
    <Link
      href={TEAMS_PATH}
      className="inline-flex w-fit items-center gap-0.5 py-1 text-muted-foreground text-sm hover:text-foreground"
    >
      <ChevronLeft className="h-6 w-4" preserveAspectRatio="xMidYMid slice" />
      {t("back")}
    </Link>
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

// 読み込み中の読み上げの箱。中にスケルトンを置く。
export function TeamLoading({ children }: { children: ReactNode }) {
  const t = useTranslations("teams");
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      {children}
    </div>
  );
}

// 画面のデータが無い間の表示。読み込み中(その画面のスケルトン)と、初回の読み込みの失敗。
export function TeamLoadState({
  status,
  loading,
  onRetry,
}: {
  // nullは読み込み中。
  status: TeamFailure | null;
  // 読み込み中に出す、その画面のスケルトン。
  loading: ReactNode;
  onRetry: () => void;
}) {
  const t = useTranslations("teams");
  if (status === null) return <TeamLoading>{loading}</TeamLoading>;
  return (
    <div
      role={status === "offline" ? undefined : "alert"}
      className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm"
    >
      <p>{t(status === "offline" ? "offline" : "loadFailed")}</p>
      <Button variant="outline" onClick={onRetry}>
        {t("retry")}
      </Button>
    </div>
  );
}
