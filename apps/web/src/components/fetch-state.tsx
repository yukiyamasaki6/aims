import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

// 取得中の表示。読み込み後の画面と形を揃えるため、骨組みは画面ごとに渡す。
export function LoadingState({ loading }: { loading: ReactNode }) {
  return (
    <div role="status" aria-busy="true">
      {loading}
    </div>
  );
}

// 取得中・オフライン・失敗の表示。okは画面ごとに描画するため受け取らない。
// loading以外は、親(flex列)の残りの領域の中心(縦横とも)に置く。
export function FetchState({
  view,
  onRetry,
  loading,
}: {
  view: { status: "loading" | "offline" | "error" };
  onRetry: () => void;
  loading: ReactNode;
}) {
  const t = useTranslations("shared");
  if (view.status === "loading") return <LoadingState loading={loading} />;
  const offline = view.status === "offline";
  return (
    <div
      role={offline ? undefined : "alert"}
      className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm"
    >
      <p>{t(offline ? "fetchOffline" : "fetchFailed")}</p>
      <Button variant="outline" onClick={onRetry}>
        {t("fetchRetry")}
      </Button>
    </div>
  );
}
