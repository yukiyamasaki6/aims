import { useTranslations } from "next-intl";
import { BusyButton } from "./busy-button";

// オフライン・失敗の表示。取得中と成功は画面ごとに描画するため受け取らない。
// retrying: 失敗を表示したまま取り直している間。文を残し、再試行を処理中にする。
// 親(flex列)の残りの領域の中心(縦横とも)に置く。
export function FetchState({
  view,
  retrying,
  onRetry,
}: {
  view: { status: "offline" | "error" };
  retrying: boolean;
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
      <BusyButton variant="outline" busy={retrying} onClick={onRetry}>
        {t("fetchRetry")}
      </BusyButton>
    </div>
  );
}
