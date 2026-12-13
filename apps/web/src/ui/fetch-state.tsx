import { useTranslations } from "next-intl";
import { Button } from "./button";

// オフライン・失敗の表示。取得中と成功は画面ごとに描画するため受け取らない。
// 親(flex列)の残りの領域の中心(縦横とも)に置く。
export function FetchState({
  view,
  onRetry,
}: {
  view: { status: "offline" | "error" };
  onRetry: () => void;
}) {
  const t = useTranslations("shared");
  const offline = view.status === "offline";
  return (
    <div
      role={offline ? undefined : "alert"}
      className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm"
    >
      <p>{t(offline ? "offline" : "fetchFailed")}</p>
      <Button variant="outline" onClick={onRetry}>
        {t("fetchRetry")}
      </Button>
    </div>
  );
}
